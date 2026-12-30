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
import type { FunctionChecks } from "../props/function-checks";
import type { StandardSchemaV1 } from "../props/schema";
import { setBounded } from "../utils/bounded-map";
import { isInstance, normalizeError } from "../utils/error";
import { isPromise } from "../utils/realm-values";
import { generateShortUID } from "../utils/uid";
import { CallFunctions } from "./call-functions";
import type { MessageHandler, Messenger } from "./messenger";
import { registerRemoteWrapper, remoteWrappers } from "./remote-wrappers";
import type { CallableFunction, FunctionRef } from "./types";
import {
	createFunctionRef,
	decodeArguments,
	decodeFromWire,
	encodeArguments,
	encodeForWire,
	type FunctionDecoder,
	type FunctionEncoder,
} from "./value-codec";
import { callFailure } from "./wire-error";

/**
 * The messenger operations a bridge uses.
 * @internal
 */
type BridgeMessenger = Pick<Messenger, "send" | "on" | "rejectPending">;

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

/** Settles the wait for one result. */
type Waiter = Record<"resolve" | "reject", (value: unknown) => void>;

/**
 * Passes a promise's outcome to a waiter without keeping the waiter alive. A
 * separate function, so that no closure here holds anything else.
 */
function follow(promise: Promise<unknown>, waiter: WeakRef<Waiter>): void {
	promise.then(
		(value) => waiter.deref()?.resolve(value),
		(error: unknown) => waiter.deref()?.reject(error),
	);
}

/** Refuses a function or a promise in a call that carries data only, on either side. */
function rejectFunction(path: readonly string[] = []): never {
	throw new ForgeFrameError(
		"VALIDATION",
		`Cannot send a function or a promise${path.length > 0 ? ` at ${path.join(".")}` : ""}: calls to a peer's exports carry data only`,
	);
}

/**
 * Encodes a call's result. A failure of the result's own code, such as a
 * `toJSON()` that throws, reaches the caller as `VALIDATION`, because the
 * callback itself succeeded.
 */
function encodeResult(
	result: unknown,
	encodeFunction: FunctionEncoder,
	schema: StandardSchemaV1 | undefined,
): unknown {
	try {
		return encodeForWire(result, encodeFunction, schema, ["result"]);
	} catch (error) {
		if (isInstance(error, ForgeFrameError)) throw error;
		throw new ForgeFrameError(
			"VALIDATION",
			`Could not encode the result: ${normalizeError(error).message}`,
			{ cause: error },
		);
	}
}

/** Previous and possibly delivered snapshots share this bounded recovery pool. */
const MAX_RETAINED_FUNCTIONS = MAX_FUNCTIONS * 2;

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
	/** Functions in calls; `undefined` for a channel whose calls carry data only. */
	readonly #callFunctions: CallFunctions | undefined;
	/** Keeps the waiters for results alive until {@link destroy}. */
	readonly #waiters = new Set<Waiter>();
	/** The window whose functions this bridge received in calls. */
	#callPeer: { win: Window; origin: string } | undefined;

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
		if (callMessageName === MESSAGE_NAME.CALL)
			this.#callFunctions = this.#createCallFunctions();
		this.#setupCallHandler();
	}

	/**
	 * Functions in calls live until the other window collects them. A peer's
	 * exports are relayed through the consumer, so releases would need relaying
	 * too; those calls carry data only.
	 */
	#createCallFunctions(): CallFunctions {
		const callFunctions = new CallFunctions((releases) => {
			if (!this.#callPeer) return;
			const { win, origin } = this.#callPeer;
			// No timeout: a popup that shows a bank page for minutes still gets it
			// on its return. The end of the session rejects it.
			this.messenger
				.send(win, origin, MESSAGE_NAME.RELEASE, releases, null)
				.catch(() => undefined);
		});
		this.messenger.on(MESSAGE_NAME.RELEASE, (releases, source) => {
			if (this.isExpectedSource(source)) callFunctions.acceptReleases(releases);
		});
		return callFunctions;
	}

	/** Registers a call's functions, and collects their IDs in case it is not sent. */
	#encodeCallFunction(registered: string[]): FunctionEncoder {
		return (fn, checks, path) =>
			this.#callFunctions
				? this.#callFunctions.send(fn, checks, registered)
				: rejectFunction(path);
	}

	/** Creates the wrappers for functions a call from `win` carries. */
	#decodeCallFunction(win: Window, origin: string): FunctionDecoder {
		return (ref, checks) => {
			if (!this.#callFunctions) return rejectFunction();
			this.#callPeer = { win, origin };
			return this.#callFunctions.receive(ref, checks, () =>
				this.#createRemoteWrapper(ref, win, origin, checks),
			);
		};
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
		return createFunctionRef(this.#retainLocalFunction(fn, checks), fn);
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
			const registered: string[] = [];
			let posted = false;
			let unwatch: (() => void) | undefined;
			try {
				const encodedArgs = encodeArguments(
					args,
					this.#encodeCallFunction(registered),
					checks?.args,
				);
				unwatch = this.#watchRemoteCall(targetWin, targetOrigin);
				const encodedResult = await this.messenger.send(
					targetWin,
					targetOrigin,
					this.callMessageName,
					{ id: ref.id, args: encodedArgs },
					null,
					() => {
						posted = true;
					},
				);
				const result = decodeFromWire(
					encodedResult,
					this.#decodeCallFunction(targetWin, targetOrigin),
					checks?.returns,
					["result"],
				);
				return checks ? checks.checkResult(result) : result;
			} catch (error) {
				if (!posted) this.#callFunctions?.rollBack(registered);
				throw error;
			} finally {
				unwatch?.();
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
		this.messenger.on<{ id?: unknown; args?: unknown } | null | undefined>(
			this.callMessageName,
			async (call, source) => {
				if (!this.isExpectedSource(source)) {
					throw new ForgeFrameError(
						"ORIGIN_REJECTED",
						"Function call rejected from unexpected window",
					);
				}
				const { id, args } = call ?? {};
				if (typeof id !== "string" || !Array.isArray(args))
					throw new ForgeFrameError("VALIDATION", "Malformed function call");
				const entry =
					this.#localFunctions.get(id) ?? this.#callFunctions?.find(id);
				// Decoded even for a missing function, so that the ones the
				// arguments carry are collected and released.
				const decodedArgs = decodeArguments(
					args,
					this.#decodeCallFunction(source.window, source.domain),
					entry?.checks?.args,
				);
				if (!entry) {
					throw new ForgeFrameError(
						"CLOSED",
						`Function with id "${id}" not found`,
					);
				}
				const { fn, checks } = entry;
				// Outside the try: a rejected argument is ForgeFrame's failure.
				const checkedArgs = checks
					? checks.checkArguments(decodedArgs)
					: decodedArgs;
				const session = this.#callFunctions?.session;
				let result: unknown;
				try {
					result = await this.#waitFor(fn(...checkedArgs));
				} catch (error) {
					throw callFailure(error, remoteWrappers.has(fn));
				}
				return this.#encodeCallResult(
					checks ? checks.resultToSend(result) : result,
					checks?.returns,
					session,
				);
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
	 * Waits for a function's result. A promise that the app keeps and never
	 * settles would otherwise hold every closed instance that waited for it.
	 */
	async #waitFor(result: unknown): Promise<unknown> {
		if (!isPromise(result)) return result;
		let waiter = {} as Waiter;
		const outcome = new Promise((resolve, reject) => {
			waiter = { resolve, reject };
		});
		this.#waiters.add(waiter);
		follow(result, new WeakRef(waiter));
		try {
			return await outcome;
		} finally {
			this.#waiters.delete(waiter);
		}
	}

	/**
	 * Encodes a result, keeping its functions only when it can be sent.
	 *
	 * @param session - The session the call arrived in. Once it has ended,
	 * nobody is left to release functions. Data still goes out, because the
	 * browser can show the page that made the call again.
	 */
	#encodeCallResult(
		result: unknown,
		schema: StandardSchemaV1 | undefined,
		session: object | undefined,
	): unknown {
		const registered: string[] = [];
		const encodeFunction = this.#encodeCallFunction(registered);
		try {
			return encodeResult(
				result,
				(fn, checks, path) => {
					if (this.#callFunctions?.session !== session)
						throw new ForgeFrameError(
							"CLOSED",
							"The session ended before the call returned a function",
						);
					return encodeFunction(fn, checks, path);
				},
				schema,
			);
		} catch (error) {
			this.#callFunctions?.rollBack(registered);
			throw error;
		}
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
		this.clearCallFunctions();
		this.#endedSessions.set(targetWin, message);
		this.rejectRemoteCalls(targetWin, new ForgeFrameError("CLOSED", message));
	}

	/** Forgets the functions that crossed in calls, once their session has ended. */
	clearCallFunctions(): void {
		this.#callFunctions?.clear();
		if (this.#callPeer)
			this.messenger.rejectPending(
				MESSAGE_NAME.RELEASE,
				this.#callPeer.win,
				new ForgeFrameError("CLOSED", "The session ended"),
			);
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
		this.clearCallFunctions();
		this.#remoteFunctions.clear();
		this.#waiters.clear();
		for (const watch of this.#callWatches.values()) clearTimeout(watch.timer);
		this.#callWatches.clear();
	}
}

/**
 * Encodes a value whose functions belong to one of the bridge's batches.
 *
 * @param value - The value to encode
 * @param bridge - The function bridge that registers its functions
 * @param schema - The local schema of this value
 * @param path - The value's position, for error messages
 * @throws ForgeFrameError `VALIDATION` for a value that cannot cross
 *
 * @internal
 */
export function serializeFunctions(
	value: unknown,
	bridge: FunctionBridge,
	schema?: StandardSchemaV1,
	path?: readonly string[],
): unknown {
	return encodeForWire(
		value,
		(fn, checks) => bridge.serialize(fn, checks),
		schema,
		path,
	);
}

/**
 * Decodes a value whose functions belong to one of the other bridge's batches.
 *
 * @param value - The value to decode
 * @param bridge - The function bridge that creates the callable wrappers
 * @param targetWin - The window containing the original functions
 * @param targetOrigin - The origin of the target window
 * @param schema - The local schema of this value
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
	path?: readonly string[],
): unknown {
	return decodeFromWire(
		value,
		(ref, checks) => bridge.deserialize(ref, targetWin, targetOrigin, checks),
		schema,
		path,
	);
}
