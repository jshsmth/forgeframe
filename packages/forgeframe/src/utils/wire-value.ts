/**
 * Internal helpers for preserving non-JSON runtime values on ForgeFrame's wire formats.
 */

import type { FunctionRef } from "../communication/types";
import { VERSION } from "../constants";
import { ForgeFrameError } from "../errors";
import { stringifyForWire } from "./json";
import {
	dateToIso,
	hasMarker,
	isCrossOriginObject,
	isNonArrayObject,
	isObjectRecord,
	isPlainObject,
	isPromise,
} from "./realm-values";

/** A value's position, for error messages. Array entries keep their number. @internal */
export type WirePath = readonly (string | number)[];

interface DateWireValue {
	__forgeframe_wire_type__: "date";
	/** `null` stands for an invalid `Date`, so encoding and decoding must agree on it. */
	__forgeframe_wire_value__: string | null;
}

interface PatternWireValue {
	__forgeframe_wire_type__: "regexp";
	__forgeframe_wire_value__: { source: string; flags: string };
}

interface RecordWireValue {
	__forgeframe_wire_type__: "record";
	__forgeframe_wire_value__: Record<string, unknown>;
}

/**
 * The field that makes a record a marker. Only the codec writes it, because a
 * user record that has it crosses inside a `"record"` marker, whatever its
 * type. A later 3.x release can therefore add a marker type without changing
 * what older data means.
 * @internal
 */
export const WIRE_TYPE_KEY = "__forgeframe_wire_type__";

/** Escapes user data that has the reserved field, including the escape marker itself. */
export function escapeWireRecord(
	value: Record<string, unknown>,
): Record<string, unknown> | RecordWireValue {
	return Object.hasOwn(value, WIRE_TYPE_KEY)
		? { __forgeframe_wire_type__: "record", __forgeframe_wire_value__: value }
		: value;
}

/** A marker's payload, by type. @internal */
export type WireMarker =
	| { type: "date"; value: Date }
	| { type: "error"; value: Record<string, unknown> }
	| { type: "regexp"; value: RegExp }
	| { type: "record"; value: Record<string, unknown> }
	| { type: "function" | "promise"; value: FunctionRef };

/**
 * Reads the marker a parsed record is, or `undefined` for ordinary data.
 * Extra fields are ignored, so a later release can add some.
 *
 * @throws ForgeFrameError `VALIDATION` for a malformed marker or a type this
 * version does not know, which would otherwise arrive as ordinary data, and for
 * a regular expression that this browser cannot build
 * @param path - Where the record is, for the error message
 * @internal
 */
export function readWireMarker(
	record: object,
	path: WirePath = [],
): WireMarker | undefined {
	if (!Object.hasOwn(record, WIRE_TYPE_KEY)) return undefined;
	const marker = record as Record<string, unknown>;
	const type = marker[WIRE_TYPE_KEY];
	const value = marker.__forgeframe_wire_value__;
	if (type === "date" && (typeof value === "string" || value === null))
		return { type, value: new Date(value ?? Number.NaN) };
	if (type === "regexp" && isNonArrayObject(value))
		return { type, value: buildPattern(value, path) };
	if ((type === "record" || type === "error") && isNonArrayObject(value))
		return { type, value };
	if (
		(type === "function" || type === "promise") &&
		typeof marker.id === "string" &&
		typeof marker.name === "string"
	)
		return { type, value: record as FunctionRef };
	throw new ForgeFrameError(
		"VALIDATION",
		`Received a ${JSON.stringify(type)} marker that ForgeFrame ${VERSION} cannot read`,
	);
}

/** Builds a received regular expression, whose syntax this browser may not know. */
function buildPattern(
	{ source, flags }: Record<string, unknown>,
	path: WirePath,
): RegExp {
	try {
		return new RegExp(String(source), String(flags));
	} catch (cause) {
		throw new ForgeFrameError(
			"VALIDATION",
			`This browser cannot build the regular expression at ${describePath(path)}: ${(cause as Error).message}`,
			{ cause },
		);
	}
}

const describePath = (path: WirePath): string => path.join(".") || "the root";

/**
 * Built-in objects whose data JSON drops, by `toString` tag. They reject even
 * with fields of their own.
 */
const UNSENDABLE_TAGS = tagSet(
	"Window BigInt Map Set WeakMap WeakSet WeakRef Blob File FormData URLSearchParams Headers Request Response ReadableStream WritableStream TransformStream ArrayBuffer SharedArrayBuffer",
);

/**
 * Tags an object can have when it has no fields and still crosses intact: a
 * class instance, a `Date`, the boxed primitives that JSON unboxes, and browser
 * objects whose entries are fields, such as an element's `dataset`.
 */
const EMPTY_SENDABLE_TAGS = tagSet(
	"Object Date String Number Boolean DOMStringMap DOMTokenList DOMStringList Storage",
);

/** What `toString` returns for each of these names. */
function tagSet(names: string): ReadonlySet<string> {
	return new Set(names.split(" ").map((name) => `[object ${name}]`));
}

/**
 * Names a value that JSON would change without an error, or returns
 * `undefined` for one that can cross. Works for values from any window.
 */
function describeUnsendable(value: unknown): string | undefined {
	if (typeof value === "symbol") return "symbol";
	if (typeof value === "number")
		return Number.isFinite(value) ? undefined : String(value);
	if (!isNonArrayObject(value) || isPlainObject(value)) return undefined;
	const tag = Object.prototype.toString.call(value);
	if (UNSENDABLE_TAGS.has(tag) || ArrayBuffer.isView(value))
		return tag.slice(8, -1);
	// Its data would arrive without the value. Promise.resolve() makes it a real one.
	if (typeof (value as { then?: unknown }).then === "function")
		return "a library's own promise";
	// Every node reads these two from a prototype, in any window.
	if (
		"nodeType" in value &&
		"ownerDocument" in value &&
		!Object.hasOwn(value, "nodeType")
	)
		return "DOM node";
	// Any other type that names itself and shows JSON no field, such as an
	// AbortSignal, so that a type added to the platform later rejects too.
	return EMPTY_SENDABLE_TAGS.has(tag) || Object.keys(value).length > 0
		? undefined
		: tag.slice(8, -1);
}

/**
 * Whether a value is a class instance that would arrive as `{}`. Its data can
 * be in private fields, which nothing tells apart from an empty instance. One
 * with a `toJSON()` has chosen what it sends. A dictionary whose prototype is
 * itself empty, as some query parsers return, is no instance.
 */
function isDatalessInstance(value: unknown): boolean {
	if (
		!isNonArrayObject(value) ||
		isPlainObject(value) ||
		Object.prototype.toString.call(value) !== "[object Object]" ||
		Object.keys(value).length > 0 ||
		typeof (value as { toJSON?: unknown }).toJSON === "function"
	)
		return false;
	const prototype: object = Object.getPrototypeOf(value);
	return (
		Object.getPrototypeOf(prototype) !== null ||
		Reflect.ownKeys(prototype).length > 0
	);
}

/**
 * Whether {@link assertSendable} rejects an object that has no enumerable
 * field, which a copy of its fields would hide.
 * @internal
 */
export function isDataless(value: object): boolean {
	return (
		Object.keys(value).length === 0 &&
		(describeUnsendable(value) !== undefined || isDatalessInstance(value))
	);
}

/**
 * Whether {@link assertSendable} rejects an object as a whole, such as a `File`,
 * even when it has fields of its own. An own `then` is one of those fields.
 * @internal
 */
export function isUnsendable(value: object): boolean {
	return (
		!isPlainObject(value) &&
		!Object.hasOwn(value, "then") &&
		describeUnsendable(value) !== undefined
	);
}

/** Recognizes a browser event from any window, and React's wrapper around one. */
function isDomEvent(value: unknown): boolean {
	return (
		isObjectRecord(value) &&
		(isNativeEvent(value) || isNativeEvent(value.nativeEvent)) &&
		!isPlainObject(value)
	);
}

function isNativeEvent(event: unknown): boolean {
	return (
		isObjectRecord(event) &&
		"isTrusted" in event &&
		typeof event.composedPath === "function"
	);
}

/** The error for a value of a kind that cannot cross. */
function unsendable(
	kind: string,
	path: WirePath,
	options?: ErrorOptions,
): ForgeFrameError {
	return new ForgeFrameError(
		"VALIDATION",
		`Cannot send a value at ${describePath(path)}: ${kind} does not survive JSON. Send plain data, a Date or a function instead.`,
		options,
	);
}

/**
 * Rejects another site's window or location. Check it before anything else
 * reads the value, which would throw the browser's own error.
 *
 * @throws ForgeFrameError `VALIDATION`
 * @internal
 */
export function assertReadable(value: object, path: WirePath): void {
	if (isCrossOriginObject(value))
		throw unsendable("another site's window", path);
}

/** Recognizes a BigInt and the object that boxes one. */
function isBigInt(value: unknown): boolean {
	return Object.prototype.toString.call(value) === "[object BigInt]";
}

/** Rejects a BigInt, unless the app gave them a `toJSON()`. */
function assertBigIntEncodes(value: unknown, path: WirePath): void {
	try {
		JSON.stringify(value);
	} catch (cause) {
		// An error that the app's own toJSON() throws reaches the caller as it is.
		if (!(cause instanceof TypeError)) throw cause;
		throw unsendable("BigInt", path, { cause });
	}
}

/**
 * Rejects a value that JSON would change without a warning. Check it after
 * `toJSON()`, whose result replaces the value.
 *
 * @param path - Where the value is, for the error message
 * @throws ForgeFrameError `VALIDATION`
 * @internal
 */
export function assertSendable(value: unknown, path: WirePath): void {
	if (isBigInt(value)) assertBigIntEncodes(value, path);
	if (isObjectRecord(value)) assertReadable(value, path);
	if (isDomEvent(value))
		throw new ForgeFrameError(
			"VALIDATION",
			`Cannot send a DOM event at ${describePath(path)}. A click handler such as onClick={props.onCancel} passes its event to the callback; write onClick={() => props.onCancel()} instead.`,
		);
	if (Array.isArray(value)) return;
	const kind = describeUnsendable(value);
	if (kind) throw unsendable(kind, path);
	if (isDatalessInstance(value))
		throw new ForgeFrameError(
			"VALIDATION",
			`Cannot send a value at ${describePath(path)}: a class instance without enumerable fields would arrive as {}. Send a plain object, or give its class a toJSON() method.`,
		);
}

/**
 * Marks every promise in a value that waits to be sent as handled, because it
 * can reject before its turn. Reads plain data only, and runs no getter.
 * @internal
 */
export function handlePromises(waiting: unknown): void {
	// A set also visits what is added on the way, and no value twice.
	const found = new Set([waiting]);
	for (const value of found) {
		if (isPromise(value)) continue;
		if (Array.isArray(value) || isPlainObject(value))
			for (const key of Object.keys(value))
				found.add(Object.getOwnPropertyDescriptor(value, key)?.value);
	}
}

/** Rejects array entries that JSON would silently change to null. @internal */
export function assertDefinedArrayEntry(value: unknown, path: WirePath): void {
	if (value === undefined) {
		throw new ForgeFrameError(
			"VALIDATION",
			`Cannot serialize undefined array entry at ${JSON.stringify(path.map(String))}; use null with nullable() or an item default`,
		);
	}
}

/**
 * Checks that a value can cross without running custom JSON encoders. The walk
 * reuses `path`, restoring it unless a value is rejected.
 * @internal
 */
export function assertAdmissible(
	value: unknown,
	path: (string | number)[] = [],
	seen: Set<object> = new Set<object>(),
): void {
	if (!isObjectRecord(value)) {
		if (!isPlainScalar(value)) assertSendable(value, path);
		return;
	}
	if (seen.has(value)) return;
	assertReadable(value, path);
	if (hasMarker(value)) return;
	// Encoded values are checked during delivery after their encoder runs. Arrays
	// are walked, as the JSON bridge never converts them through `toJSON()`.
	if (!Array.isArray(value) && hasJsonEncoder(value)) return;
	assertSendable(value, path);
	seen.add(value);
	if (Array.isArray(value)) {
		for (let index = 0; index < value.length; index++) {
			path.push(index);
			assertDefinedArrayEntry(value[index], path);
			assertAdmissible(value[index], path, seen);
			path.pop();
		}
		return;
	}
	const fields = Object.entries(value);
	for (let index = 0; index < fields.length; index++) {
		const field = fields[index] as [string, unknown];
		const key = field[0];
		const entry = field[1];
		// Bridge encoding omits this field, so it cannot change a delivered array.
		if (key === "__proto__" || isPlainScalar(entry)) continue;
		path.push(key);
		assertAdmissible(entry, path, seen);
		path.pop();
	}
}

/**
 * Recognizes the primitives that cross as they are, which most values are. A
 * page can give a kind of primitive a tag, which {@link assertSendable} reads.
 * @internal
 */
export function isPlainScalar(value: unknown): boolean {
	switch (typeof value) {
		case "string":
			return !(Symbol.toStringTag in String.prototype);
		case "number":
			return (
				Number.isFinite(value) && !(Symbol.toStringTag in Number.prototype)
			);
		case "boolean":
			return !(Symbol.toStringTag in Boolean.prototype);
		default:
			return value === undefined || value === null;
	}
}

/** Detects methods without invoking computed encoders during admission. */
function hasJsonEncoder(value: object): boolean {
	for (
		let current: object | null = value;
		current;
		current = Object.getPrototypeOf(current)
	) {
		const descriptor = Object.getOwnPropertyDescriptor(current, "toJSON");
		if (descriptor)
			return "value" in descriptor
				? typeof descriptor.value === "function"
				: typeof descriptor.get === "function";
	}
	return false;
}

/** Encodes a Date as a JSON-safe wrapper for cross-window transport. @internal */
export function encodeDateWireValue(value: Date): DateWireValue {
	return {
		__forgeframe_wire_type__: "date",
		__forgeframe_wire_value__: dateToIso(value),
	};
}

/** Encodes a regular expression without its `lastIndex`. @internal */
export function encodePattern({ source, flags }: RegExp): PatternWireValue {
	return {
		__forgeframe_wire_type__: "regexp",
		__forgeframe_wire_value__: { source, flags },
	};
}

/** The platform's raw-JSON brand check, resolved once when the runtime has one. */
const nativeIsRawJSON = (JSON as { isRawJSON?: unknown }).isRawJSON;

/**
 * Recognizes native raw JSON, including values from another realm, when the
 * runtime supports it.
 * @internal
 */
export function isRawJsonValue(value: object): boolean {
	return typeof nativeIsRawJSON === "function" && nativeIsRawJSON(value);
}

/**
 * Applies native JSON conversion once: a callable `toJSON(key)`, then
 * primitive-wrapper unboxing. The result is not converted again. Callers
 * decide which values convert; bridge arrays never do.
 * @internal
 */
export function toJsonValue(value: object, key: string): unknown {
	const toJSON = (value as { toJSON?: unknown }).toJSON;
	const converted =
		typeof toJSON === "function" ? toJSON.call(value, key) : value;
	return isObjectRecord(converted) && !isPlainObject(converted)
		? unboxJsonPrimitive(converted)
		: converted;
}

/** Uses native unboxing without probing records through throwing slot checks. */
function unboxJsonPrimitive(value: object): unknown {
	// An array from toJSON() stays as it is, so the bridge still encodes its entries.
	// A boxed BigInt does too, so the bridge rejects it with its path.
	if (Array.isArray(value) || isBigInt(value)) return value;
	// The dummy encoder returns the value after the native toJSON lookup.
	// An empty property list skips record fields entirely, while native JSON
	// still unboxes primitive wrappers. Return that conversion so coercion
	// hooks run once, including for wrappers with customized prototypes.
	const json = stringifyForWire({ toJSON: () => value }, "a value", []);
	// Only a boxed NaN or infinity encodes as null; the codec then rejects it.
	if (json === "null") return Number.NaN;
	return json === "{}" || json === undefined ? value : JSON.parse(json);
}
