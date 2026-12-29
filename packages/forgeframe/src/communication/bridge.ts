/**
 * @packageDocumentation
 * Function bridge for cross-domain function calls.
 *
 * @remarks
 * This module enables passing functions as props across window boundaries
 * by converting them to references that can be called via postMessage.
 */

import { MESSAGE_NAME } from "../constants";
import { ForgeFrameError } from "../errors";
import {
	type FunctionChecks,
	getFunctionChecks,
	getNestedSchema,
} from "../props/function-checks";
import type { StandardSchemaV1 } from "../props/schema";
import { setBounded } from "../utils/bounded-map";
import { isDate } from "../utils/realm-values";
import { generateShortUID } from "../utils/uid";
import {
	assertDefinedArrayEntry,
	assertSendable,
	encodeDateWireValue,
	escapeWireRecord,
	isRawJsonValue,
	readWireMarker,
	toJsonValue,
} from "../utils/wire-value";
import type { MessageHandler, Messenger } from "./messenger";
import type { FunctionRef } from "./types";

/**
 * The messenger operations a bridge uses.
 * @internal
 */
type BridgeMessenger = Pick<Messenger, "send" | "on" | "rejectPending">;

/**
 * Generic function type for cross-domain callable functions.
 * @internal
 */
export type CallableFunction = (
	...args: unknown[]
) => unknown | Promise<unknown>;

/**
 * Delay before, and timeout of, each check that a window with pending calls
 * still answers. A document that went away without teardown never answers.
 * @internal
 */
const CALL_LIVENESS_MS = 10_000;

const UNRESPONSIVE_WINDOW_ERROR =
	"The other window stopped responding before the call completed";

/** Pending calls to one window and its next liveness check. @internal */
interface CallWatch {
	calls: number;
	timer: ReturnType<typeof setTimeout> | undefined;
}

/** A function this window sent, with the checks its declaration requires. @internal */
interface LocalFunctionEntry {
	fn: CallableFunction;
	checks: FunctionChecks | undefined;
}

/** Cached callable together with the remote identity it targets. @internal */
interface RemoteFunctionEntry {
	wrapper: CallableFunction;
	checks: FunctionChecks | undefined;
	targetWin: Window;
	targetOrigin: string;
}

/**
 * Maximum number of function references to keep in each registry.
 * @internal
 */
const MAX_FUNCTIONS = 500;

/**
 * Wrappers this module created for functions in other windows. A relayed
 * wrapper's own failure (such as `CLOSED`) is ForgeFrame's, so it keeps its code.
 * @internal
 */
const remoteWrappers = new WeakSet<CallableFunction>();

/** Names a wrapper after the function it calls and records it as ForgeFrame's. */
function registerRemoteWrapper(
	wrapper: CallableFunction,
	name: string,
): CallableFunction {
	Object.defineProperty(wrapper, "name", { value: name, configurable: true });
	remoteWrappers.add(wrapper);
	return wrapper;
}

/**
 * Creates one function that forwards each call to the remote wrapper that is
 * current when the call starts, so a saved copy outlives replacements.
 *
 * @param name - The function's `name`
 * @param getCurrent - Reads the current wrapper; `undefined` rejects the call
 * with `CLOSED`
 * @internal
 */
export function createForwardingWrapper(
	name: string,
	getCurrent: () => CallableFunction | undefined,
): CallableFunction {
	return registerRemoteWrapper(async (...args) => {
		const current = getCurrent();
		if (!current)
			throw new ForgeFrameError(
				"CLOSED",
				"The consumer no longer provides this callback prop",
			);
		return current(...args);
	}, name);
}

/** Previous and possibly delivered snapshots share this bounded recovery pool. */
const MAX_RETAINED_FUNCTIONS = MAX_FUNCTIONS * 2;

/**
 * Checks if a key is safe to assign on reconstructed objects.
 * @internal
 */
export function isSafeObjectKey(key: string): boolean {
	return key !== "__proto__";
}

/**
 * Handles serialization and deserialization of functions for cross-domain calls.
 *
 * @remarks
 * When you pass a function as a prop, it gets converted to a reference
 * that can be called across domains via postMessage. The bridge maintains
 * mappings of local and remote functions.
 *
 * Its members are `#private`, as in the consumer transport and the host props
 * runtime, because the minifier shortens those names but not `private` ones.
 *
 * @internal
 */
export class FunctionBridge {
	#localFunctions = new Map<string, LocalFunctionEntry>();

	/** A function's IDs: one per set of call checks it was sent under. */
	#localFunctionIds = new WeakMap<
		CallableFunction,
		Map<FunctionChecks | undefined, string>
	>();

	#remoteFunctions = new Map<string, RemoteFunctionEntry>();

	/**
	 * Tracks function IDs from the current serialization batch.
	 * Used for cleanup of stale references when props are updated.
	 * @internal
	 */
	#currentBatchIds = new Set<string>();
	/** Registrations created by a batch, removable before any delivery attempt. */
	#newBatchIds = new Set<string>();
	#batchMode: "replace" | "append" | null = null;
	/** Rejection messages for windows whose host session ended. */
	#endedSessions = new WeakMap<Window, string>();
	/** Windows with pending calls, checked periodically for a listener. */
	#callWatches = new Map<Window, CallWatch>();

	/**
	 * Creates a new FunctionBridge instance.
	 *
	 * @param messenger - The messenger to use for cross-domain calls
	 * @param isExpectedSource - Admits browser-verified callers for this bridge;
	 * there is no permissive default.
	 * @param callMessageName - Internal call channel, separating peer relays from prop/export batches.
	 */
	constructor(
		private messenger: BridgeMessenger,
		private isExpectedSource: (
			source: Parameters<MessageHandler>[1],
		) => boolean,
		private callMessageName: string = MESSAGE_NAME.CALL,
	) {
		this.#setupCallHandler();
	}

	/**
	 * Serializes a local function to a transferable reference.
	 *
	 * @remarks
	 * A retained function reuses its ID until batch reconciliation removes
	 * it. Serialization also records that identity in the current batch.
	 *
	 * @param fn - The function to serialize
	 * @param checks - Call checks from the local definition. A function sent
	 * under different checks gets an ID for each.
	 * @returns A function reference that can be sent across domains
	 */
	serialize(fn: CallableFunction, checks?: FunctionChecks): FunctionRef {
		return {
			__forgeframe_wire_type__: "function",
			id: this.#retainLocalFunction(fn, checks),
			name: fn.name || "anonymous",
		};
	}

	/** Reconciles the retained identity, capacity and current batch as one registry operation. */
	#retainLocalFunction(
		fn: CallableFunction,
		checks: FunctionChecks | undefined,
	): string {
		const ids = this.#localFunctionIds.get(fn) ?? new Map();
		// A new host session may already have acknowledged queued props using this ID.
		const id: string = ids.get(checks) ?? generateShortUID();
		const retained = this.#localFunctions.has(id);
		this.#assertLocalCapacity(id, retained);
		if (!retained) {
			this.#localFunctions.set(id, { fn, checks });
			this.#localFunctionIds.set(fn, ids.set(checks, id));
			if (this.#batchMode) this.#newBatchIds.add(id);
		}
		this.#currentBatchIds.add(id);
		return id;
	}

	/** Rejects additions before mutating either registry; retained identities never get evicted. */
	#assertLocalCapacity(id: string, retained: boolean): void {
		if (
			!this.#currentBatchIds.has(id) &&
			this.#currentBatchIds.size >= MAX_FUNCTIONS
		) {
			throw new ForgeFrameError(
				"CAPACITY",
				"Function snapshot exceeds the 500 distinct callback limit",
			);
		}
		if (retained) return;
		const limit =
			this.#batchMode === "replace" ? MAX_RETAINED_FUNCTIONS : MAX_FUNCTIONS;
		if (this.#localFunctions.size >= limit) {
			throw new ForgeFrameError(
				"CAPACITY",
				limit === MAX_RETAINED_FUNCTIONS
					? "Function recovery pool is full (1000 callbacks); retry retained callbacks or reconnect"
					: "Function registry exceeds the 500 distinct callback limit",
			);
		}
	}

	/**
	 * Deserializes a function reference to a callable wrapper.
	 *
	 * @remarks
	 * The returned function, when called, will invoke the original function
	 * in the remote window via postMessage and return the result.
	 * A cached wrapper is reused only when ID, target window, target origin and
	 * call checks all match.
	 *
	 * @param ref - The function reference to deserialize
	 * @param targetWin - The window containing the original function
	 * @param targetOrigin - The origin of the target window
	 * @param checks - Call checks from the local definition
	 * @returns A callable wrapper function
	 */
	deserialize(
		ref: FunctionRef,
		targetWin: Window,
		targetOrigin: string,
		checks?: FunctionChecks,
	): CallableFunction {
		const wrapper =
			this.#findRemoteWrapper(ref.id, targetWin, targetOrigin, checks) ??
			this.#createRemoteWrapper(ref, targetWin, targetOrigin, checks);
		// Stored on every use, so the cache drops the least recently used wrapper.
		setBounded(
			this.#remoteFunctions,
			ref.id,
			{ wrapper, checks, targetWin, targetOrigin },
			MAX_FUNCTIONS,
		);
		return wrapper;
	}

	/** A remote ID is reusable only for the same browser window and verified origin. */
	#findRemoteWrapper(
		cacheKey: string,
		targetWin: Window,
		targetOrigin: string,
		checks: FunctionChecks | undefined,
	): CallableFunction | undefined {
		const cached = this.#remoteFunctions.get(cacheKey);
		return cached &&
			cached.checks === checks &&
			cached.targetWin === targetWin &&
			cached.targetOrigin === targetOrigin
			? cached.wrapper
			: undefined;
	}

	/**
	 * Remote calls have no timeout: the callback may still be running in the
	 * other window, so they settle with its result, reject on teardown, or
	 * reject when the other window stops answering liveness checks.
	 */
	#createRemoteWrapper(
		ref: FunctionRef,
		targetWin: Window,
		targetOrigin: string,
		checks: FunctionChecks | undefined,
	): CallableFunction {
		const wrapper = async (...args: unknown[]): Promise<unknown> => {
			const endedMessage = this.#endedSessions.get(targetWin);
			if (endedMessage !== undefined)
				throw new ForgeFrameError("CLOSED", endedMessage);
			const unwatch = this.#watchRemoteCall(targetWin, targetOrigin);
			try {
				const result = await this.messenger.send(
					targetWin,
					targetOrigin,
					this.callMessageName,
					{ id: ref.id, args: checks ? checks.trimArguments(args) : args },
					null,
				);
				return checks ? checks.checkResult(result) : result;
			} finally {
				unwatch();
			}
		};
		return registerRemoteWrapper(wrapper, ref.name);
	}

	/**
	 * Counts a pending call to a window and checks the window while any are
	 * pending. The returned function releases the call.
	 */
	#watchRemoteCall(targetWin: Window, targetOrigin: string): () => void {
		let watch = this.#callWatches.get(targetWin);
		if (!watch) {
			watch = { calls: 0, timer: undefined };
			this.#callWatches.set(targetWin, watch);
			this.#scheduleLivenessCheck(targetWin, targetOrigin, watch);
		}
		const active = watch;
		active.calls++;
		return () => {
			if (--active.calls > 0) return;
			clearTimeout(active.timer);
			if (this.#callWatches.get(targetWin) === active)
				this.#callWatches.delete(targetWin);
		};
	}

	/** Rejects pending calls to a window that no longer answers a liveness check. */
	#scheduleLivenessCheck(
		targetWin: Window,
		targetOrigin: string,
		watch: CallWatch,
	): void {
		watch.timer = setTimeout(() => {
			this.messenger
				.send(
					targetWin,
					targetOrigin,
					this.#livenessMessageName,
					undefined,
					CALL_LIVENESS_MS,
				)
				.then(
					() => {
						if (this.#callWatches.get(targetWin) === watch)
							this.#scheduleLivenessCheck(targetWin, targetOrigin, watch);
					},
					() => {
						// Calls that started after this watch ended have checks of their own.
						if (this.#callWatches.get(targetWin) === watch)
							this.rejectRemoteCalls(
								targetWin,
								new ForgeFrameError("CLOSED", UNRESPONSIVE_WINDOW_ERROR),
							);
					},
				);
		}, CALL_LIVENESS_MS);
	}

	/** Liveness checks use a channel of their own, answered by the same source guard. */
	get #livenessMessageName(): string {
		return `${this.callMessageName}_liveness`;
	}

	/**
	 * Sets up the handler for incoming function call messages.
	 * @internal
	 */
	#setupCallHandler(): void {
		this.messenger.on<{ id: string; args: unknown[] }>(
			this.callMessageName,
			async ({ id, args }, source) => {
				if (!this.isExpectedSource(source)) {
					throw new ForgeFrameError(
						"ORIGIN_REJECTED",
						"Function call rejected from unexpected window",
					);
				}
				const entry = this.#localFunctions.get(id);
				if (!entry) {
					throw new ForgeFrameError(
						"CLOSED",
						`Function with id "${id}" not found`,
					);
				}
				const { fn, checks } = entry;
				// Outside the try: a rejected argument is ForgeFrame's failure.
				const checkedArgs = checks ? checks.checkArguments(args) : args;
				try {
					const result = await fn(...checkedArgs);
					return checks ? checks.resultToSend(result) : result;
				} catch (error) {
					// An application callback's failure is its own, so it never
					// carries a ForgeFrame code to the caller. A relayed remote
					// wrapper's failure is ForgeFrame's and keeps its code.
					throw error instanceof ForgeFrameError && !remoteWrappers.has(fn)
						? new Error(error.message)
						: error;
				}
			},
		);
		this.messenger.on(this.#livenessMessageName, (_data, source) => {
			if (!this.isExpectedSource(source)) {
				throw new ForgeFrameError(
					"ORIGIN_REJECTED",
					"Liveness check rejected from unexpected window",
				);
			}
			return true;
		});
	}

	/**
	 * Removes a local function reference.
	 *
	 * @param id - The function reference ID to remove
	 */
	removeLocal(id: string): void {
		const entry = this.#localFunctions.get(id);
		this.#localFunctions.delete(id);
		if (entry) this.#localFunctionIds.get(entry.fn)?.delete(entry.checks);
	}

	/**
	 * Starts a new serialization batch.
	 *
	 * @remarks
	 * Call this before serializing a new set of props. After serialization,
	 * call {@link finishBatch} to clean up functions from previous batches.
	 *
	 * @example
	 * ```typescript
	 * bridge.startBatch();
	 * const serialized = serializeFunctions(props, bridge);
	 * bridge.finishBatch();
	 * ```
	 */
	startBatch(mode: "replace" | "append" = "replace"): void {
		if (this.#batchMode)
			throw new ForgeFrameError(
				"VALIDATION",
				"Function serialization batch already active",
			);
		this.#currentBatchIds.clear();
		this.#newBatchIds.clear();
		this.#batchMode = mode;
	}

	/**
	 * Finishes the current batch and removes functions not in this batch.
	 *
	 * @remarks
	 * Pass `true` after a delivery failure or successful append batch to retain both
	 * previous and newly registered references. Serialization failures use {@link abortBatch}.
	 *
	 * @param keepPrevious - If true, keeps previous batch functions (default: false)
	 */
	finishBatch(keepPrevious = false): void {
		if (!keepPrevious) {
			for (const id of this.#localFunctions.keys())
				if (!this.#currentBatchIds.has(id)) this.removeLocal(id);
		}
		this.#clearBatch();
	}

	/** Rolls back only new registrations when serialization failed before delivery. */
	abortBatch(): void {
		for (const id of this.#newBatchIds) this.removeLocal(id);
		this.#clearBatch();
	}

	/** Settles the serialization transaction without changing retained functions. */
	#clearBatch(): void {
		this.#currentBatchIds.clear();
		this.#newBatchIds.clear();
		this.#batchMode = null;
	}

	/**
	 * Releases local registrations. Bootstrap preserves weak IDs for callbacks already
	 * acknowledged by the new document; teardown also discards those identities.
	 * @param preserveIds - Keep weak callback identities without retaining callable functions.
	 */
	clearLocal(preserveIds = false): void {
		this.#localFunctions.clear();
		if (!preserveIds) this.#localFunctionIds = new WeakMap();
		this.#clearBatch();
	}

	/**
	 * Rejects this bridge's in-flight calls to a window whose document was
	 * replaced. Remote calls have no timeout, so they would otherwise never settle.
	 *
	 * @param targetWin - The window the calls were sent to
	 * @param error - The rejection reason
	 */
	rejectRemoteCalls(targetWin: Window, error: Error): void {
		this.messenger.rejectPending(this.callMessageName, targetWin, error);
	}

	/**
	 * Rejects this bridge's calls to a window whose session ended, including
	 * calls it has not dispatched yet, and later calls until
	 * {@link FunctionBridge.resumeRemoteSession}.
	 *
	 * @param targetWin - The window whose session ended
	 * @param message - The rejection message
	 */
	endRemoteSession(targetWin: Window, message: string): void {
		this.#endedSessions.set(targetWin, message);
		this.rejectRemoteCalls(targetWin, new ForgeFrameError("CLOSED", message));
	}

	/** Whether a window's session ended and no new one has started. */
	isRemoteSessionEnded(targetWin: Window): boolean {
		return this.#endedSessions.has(targetWin);
	}

	/**
	 * Accepts calls to a window again once it starts a new session.
	 *
	 * @param targetWin - The window that started a new session
	 */
	resumeRemoteSession(targetWin: Window): void {
		this.#endedSessions.delete(targetWin);
	}

	/**
	 * Clears all remote function references.
	 *
	 * @remarks
	 * Call this when the remote window is no longer accessible
	 * (e.g., closed or navigated away).
	 */
	clearRemote(): void {
		this.#remoteFunctions.clear();
	}

	/**
	 * Cleans up all function references.
	 */
	destroy(): void {
		this.clearLocal();
		this.#remoteFunctions.clear();
		for (const watch of this.#callWatches.values()) clearTimeout(watch.timer);
		this.#callWatches.clear();
	}
}

/** One encoding walk: where functions register, and where the walk is. */
interface EncodeWalk {
	bridge: FunctionBridge;
	/** Containers on the current path, for cycle detection. */
	ancestors: WeakSet<object>;
	/** The current value's position, for error messages. */
	path: string[];
}

/**
 * Encodes a value for the other window.
 *
 * @remarks
 * Functions become references, `Date`s and records with the reserved marker
 * field become markers, and values that JSON would change without an error
 * reject. Objects other than arrays and dates convert through `toJSON(key)` and
 * primitive-wrapper unboxing once, as native JSON does. Arrays encode their
 * indexed entries without calling caller-controlled methods. Native raw JSON
 * stays as is, so the message's JSON encoding writes its text.
 *
 * @param value - The value to encode
 * @param bridge - The function bridge that registers its functions
 * @param schema - The local schema of this value, which declares the checks of
 * the functions in it
 * @param path - The value's position, for error messages
 * @returns A JSON-safe copy
 * @throws ForgeFrameError `VALIDATION` for a value that cannot cross
 *
 * @internal
 */
export function serializeFunctions(
	value: unknown,
	bridge: FunctionBridge,
	schema?: StandardSchemaV1,
	path: readonly string[] = [],
): unknown {
	const walk = { bridge, ancestors: new WeakSet<object>(), path: [...path] };
	return encodeValue(walk, value, "", schema);
}

/** Encodes one value; `key` is passed to its `toJSON()`. */
function encodeValue(
	walk: EncodeWalk,
	value: unknown,
	key: string,
	schema: StandardSchemaV1 | undefined,
): unknown {
	// Arrays keep their captured indexed entries and dates keep their framing;
	// other objects convert like JSON before encoding.
	if (
		typeof value !== "object" ||
		value === null ||
		Array.isArray(value) ||
		isDate(value)
	)
		return encodeConvertedValue(walk, value, schema);
	const converted = toJsonValue(value, key);
	if (converted === value) return encodeConvertedValue(walk, value, schema);
	// Keep the source on the path, so a toJSON() result that contains it is a cycle.
	return withinAncestors(walk, value, () =>
		encodeConvertedValue(walk, converted, schema),
	);
}

/** Encodes one field or entry with its key on the path. */
function encodeNested(
	walk: EncodeWalk,
	value: unknown,
	key: string,
	schema: StandardSchemaV1 | undefined,
): unknown {
	walk.path.push(key);
	const encoded = encodeValue(walk, value, key, getNestedSchema(schema, key));
	walk.path.pop();
	return encoded;
}

/**
 * Encodes a container while it is on the traversal path, rejecting one that is
 * already on it.
 */
function withinAncestors<T>(
	{ ancestors, path }: EncodeWalk,
	value: object,
	encode: () => T,
): T {
	if (ancestors.has(value))
		throw new ForgeFrameError(
			"VALIDATION",
			`Circular reference detected at ${path.join(".")} - ${Array.isArray(value) ? "arrays" : "objects"} cannot contain circular references`,
		);
	ancestors.add(value);
	try {
		return encode();
	} finally {
		ancestors.delete(value);
	}
}

/**
 * Encodes a value that has already passed native JSON conversion.
 * Nested values still convert through {@link encodeValue}.
 */
function encodeConvertedValue(
	walk: EncodeWalk,
	value: unknown,
	schema: StandardSchemaV1 | undefined,
): unknown {
	if (typeof value === "function") {
		return walk.bridge.serialize(
			value as CallableFunction,
			getFunctionChecks(schema),
		);
	}
	assertSendable(value, walk.path);
	if (typeof value !== "object" || value === null) return value;
	// Arrays are checked first: they never carry the Date brand.
	if (Array.isArray(value)) return encodeArray(walk, value, schema);
	if (isDate(value)) return encodeDateWireValue(value);
	return encodeRecord(walk, value, schema);
}

/** Captures indexed entries once, then encodes them, rejecting undefined entries. */
function encodeArray(
	walk: EncodeWalk,
	value: unknown[],
	schema: StandardSchemaV1 | undefined,
): unknown[] {
	return withinAncestors(walk, value, () => {
		const entries: unknown[] = [];
		const length = value.length;
		for (let index = 0; index < length; index++) {
			const entry = value[index];
			assertDefinedArrayEntry(entry, [...walk.path, String(index)]);
			entries.push(entry);
		}
		return entries.map((entry, index) => {
			const key = String(index);
			const encoded = encodeNested(walk, entry, key, schema);
			// toJSON() can return undefined, which JSON would turn into null.
			assertDefinedArrayEntry(encoded, [...walk.path, key]);
			return encoded;
		});
	});
}

/**
 * Encodes own enumerable fields, skipping unsafe keys and escaping records with
 * the reserved field. Native raw JSON keeps its brand and is returned unchanged.
 */
function encodeRecord(
	walk: EncodeWalk,
	value: object,
	schema: StandardSchemaV1 | undefined,
): unknown {
	if (isRawJsonValue(value)) return value;
	return withinAncestors(walk, value, () => {
		const result: Record<string, unknown> = {};
		for (const [key, entry] of Object.entries(value))
			if (isSafeObjectKey(key))
				result[key] = encodeNested(walk, entry, key, schema);
		return escapeWireRecord(result);
	});
}

/**
 * Decodes a value the other window encoded, replacing function references with
 * callable wrappers.
 *
 * @remarks
 * Input always comes from parsed message data, so it cannot contain
 * cycles.
 *
 * @param value - The value to decode
 * @param bridge - The function bridge to use for deserialization
 * @param targetWin - The window containing the original functions
 * @param targetOrigin - The origin of the target window
 * @param schema - The local schema of this value, which declares the checks of
 * the functions in it
 * @returns A decoded copy
 * @throws ForgeFrameError `VALIDATION` for a marker this version cannot read
 *
 * @internal
 */
export function deserializeFunctions(
	value: unknown,
	bridge: FunctionBridge,
	targetWin: Window,
	targetOrigin: string,
	schema?: StandardSchemaV1,
): unknown {
	const decodeNested = (entry: unknown, key: string): unknown =>
		deserializeFunctions(
			entry,
			bridge,
			targetWin,
			targetOrigin,
			getNestedSchema(schema, key),
		);

	if (typeof value !== "object" || value === null) return value;
	if (Array.isArray(value))
		return value.map((item, index) => decodeNested(item, String(index)));

	const marker = readWireMarker(value);
	if (marker?.type === "function")
		return bridge.deserialize(
			marker.value,
			targetWin,
			targetOrigin,
			getFunctionChecks(schema),
		);
	if (marker?.type === "date") return marker.value;

	const result: Record<string, unknown> = {};
	for (const [key, entry] of Object.entries(marker?.value ?? value))
		if (isSafeObjectKey(key)) result[key] = decodeNested(entry, key);
	return result;
}
