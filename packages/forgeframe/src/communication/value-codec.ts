/**
 * @packageDocumentation
 * The one codec for values that cross windows: props, exports, and the
 * arguments and results of calls. The caller decides how functions register,
 * because their lifetimes differ.
 */

import { ForgeFrameError } from "../errors";
import {
	type FunctionChecks,
	getFunctionChecks,
	getNestedSchema,
} from "../props/function-checks";
import type { StandardSchemaV1 } from "../props/schema";
import {
	hasMarker,
	isDate,
	isError,
	isObjectRecord,
	isPromise,
	isRegExp,
} from "../utils/realm-values";
import {
	assertDefinedArrayEntry,
	assertReadable,
	assertSendable,
	encodeDateWireValue,
	encodePattern,
	escapeWireRecord,
	isPlainScalar,
	isRawJsonValue,
	readWireMarker,
	toJsonValue,
	WIRE_TYPE_KEY,
} from "../utils/wire-value";
import { promiseFromFunction, promiseToFunction } from "./promise-values";
import type { CallableFunction, FunctionRef } from "./types";
import { applicationWireError, errorFromWire } from "./wire-error";

/**
 * Checks if a key is safe to assign on reconstructed objects.
 * @internal
 */
export function isSafeObjectKey(key: string): boolean {
	return key !== "__proto__";
}

/** The reference that stands for a function in a message. @internal */
export function createFunctionRef(
	id: string,
	fn: CallableFunction,
): FunctionRef {
	return { [WIRE_TYPE_KEY]: "function", id, name: fn.name || "anonymous" };
}

/** Turns a function into the reference that crosses. @internal */
export type FunctionEncoder = (
	fn: CallableFunction,
	checks: FunctionChecks | undefined,
) => FunctionRef;

/** Turns a received reference into a callable wrapper. @internal */
export type FunctionDecoder = (
	ref: FunctionRef,
	checks: FunctionChecks | undefined,
) => CallableFunction;

/** One encoding walk: how functions encode, and where the walk is. */
interface EncodeWalk {
	encodeFunction: FunctionEncoder;
	/** The containers on the current path, and the objects whose `toJSON()` gave them. */
	ancestors: object[];
	/** The most ancestors that a container had. */
	deepest: number;
	/** The current value's position, for error messages. */
	path: (string | number)[];
}

/**
 * Encodes a value for the other window.
 *
 * @remarks
 * Functions and promises become references. `Date`s, errors, regular
 * expressions and records with the reserved marker field become markers, and
 * values that JSON would change without an error reject. Objects other than
 * those and arrays convert through `toJSON(key)` and primitive-wrapper unboxing
 * once, as native JSON does. Arrays encode their
 * indexed entries without calling caller-controlled methods. Native raw JSON
 * stays as is, so the message's JSON encoding writes its text.
 *
 * @param value - The value to encode
 * @param encodeFunction - Registers each function of the value
 * @param schema - The local schema of this value, which declares the checks of
 * the functions in it
 * @param path - The value's position, for error messages
 * @returns A copy that JSON can encode, so a caller can keep the functions it
 * registered without encoding the copy first
 * @throws ForgeFrameError `VALIDATION` for a value that cannot cross
 *
 * @internal
 */
export function encodeForWire(
	value: unknown,
	encodeFunction: FunctionEncoder,
	schema?: StandardSchemaV1,
	path: readonly string[] = [],
): unknown {
	if (isPlainScalar(value)) return value;
	const walk = { encodeFunction, ancestors: [], deepest: 0, path: [...path] };
	const encoded = encodeValue(walk, value, "", schema);
	if (walk.deepest > SAFE_DEPTH) assertStringifies(encoded);
	return encoded;
}

/** Nesting that JSON can write in every browser, and far more than data has. */
const SAFE_DEPTH = 1000;

/**
 * Rejects a value nested too deep for JSON while the caller can still roll its
 * functions back. This walk can reach deeper than JSON's own, which runs after
 * the functions are committed. The extra levels stand for the message around the
 * value and for the calls that send it.
 */
function assertStringifies(encoded: unknown): void {
	let nested = encoded;
	for (let level = 0; level < SAFE_DEPTH / 4; level++) nested = [nested];
	JSON.stringify(nested);
}

/** Encodes one value; `key` is passed to its `toJSON()`. */
function encodeValue(
	walk: EncodeWalk,
	value: unknown,
	key: string | number,
	schema: StandardSchemaV1 | undefined,
): unknown {
	if (!isObjectRecord(value))
		return encodeConvertedValue(walk, value, undefined, schema);
	assertReadable(value, walk.path);
	// Arrays keep their captured indexed entries, and values with a marker of
	// their own keep it. An error's own toJSON() could give away more than its
	// message. Other objects convert like JSON before encoding.
	if (Array.isArray(value) || hasMarker(value))
		return encodeConvertedValue(walk, value, value, schema);
	const converted = toJsonValue(value, String(key));
	// A toJSON() result that contains the value is a cycle, so both are ancestors.
	if (converted !== value) assertNoCycle(walk, value);
	return encodeConvertedValue(walk, converted, value, schema);
}

/** Encodes one field or entry with its key on the path. */
function encodeNested(
	walk: EncodeWalk,
	value: unknown,
	key: string | number,
	schema: StandardSchemaV1 | undefined,
): unknown {
	walk.path.push(key);
	const encoded = encodeValue(walk, value, key, schema);
	walk.path.pop();
	return encoded;
}

/** Encodes a value that has already passed native JSON conversion. */
function encodeConvertedValue(
	walk: EncodeWalk,
	value: unknown,
	source: object | undefined,
	schema: StandardSchemaV1 | undefined,
): unknown {
	if (typeof value === "function")
		return walk.encodeFunction(
			value as CallableFunction,
			getFunctionChecks(schema),
		);
	if (isError(value))
		return {
			[WIRE_TYPE_KEY]: "error",
			__forgeframe_wire_value__: applicationWireError(value),
		};
	if (isRegExp(value)) return encodePattern(value);
	if (isPromise(value))
		return {
			...walk.encodeFunction(
				promiseToFunction(value),
				getFunctionChecks(schema),
			),
			[WIRE_TYPE_KEY]: "promise",
		};
	assertSendable(value, walk.path);
	if (!isObjectRecord(value)) return value;
	// Arrays are checked first: they never carry the Date brand.
	if (!Array.isArray(value)) {
		if (isDate(value)) return encodeDateWireValue(value);
		if (isRawJsonValue(value)) return value;
	}
	assertNoCycle(walk, value);
	const { ancestors } = walk;
	const depth = ancestors.length;
	if (depth > walk.deepest) walk.deepest = depth;
	if (source && source !== value) ancestors.push(source);
	ancestors.push(value);
	const encoded = Array.isArray(value)
		? encodeArray(walk, value, schema)
		: encodeRecord(walk, value, schema);
	ancestors.length = depth;
	return encoded;
}

/** Rejects a container that is already on the traversal path. */
function assertNoCycle({ ancestors, path }: EncodeWalk, value: object): void {
	for (let index = 0; index < ancestors.length; index++)
		if (ancestors[index] === value)
			throw new ForgeFrameError(
				"VALIDATION",
				`Circular reference detected at ${path.join(".")} - ${Array.isArray(value) ? "arrays" : "objects"} cannot contain circular references`,
			);
}

/** Captures indexed entries once, then encodes them, rejecting undefined entries. */
function encodeArray(
	walk: EncodeWalk,
	value: unknown[],
	schema: StandardSchemaV1 | undefined,
): unknown[] {
	const { path } = walk;
	const entries: unknown[] = [];
	const length = value.length;
	for (let index = 0; index < length; index++) {
		const entry = value[index];
		if (entry === undefined) assertDefinedArrayEntry(entry, [...path, index]);
		entries.push(entry);
	}
	for (let index = 0; index < length; index++) {
		const entry = entries[index];
		// Read for every entry, because another library's schema can be a Proxy.
		const nested = getNestedSchema(schema, index);
		if (isPlainScalar(entry)) continue;
		const encoded = encodeNested(walk, entry, index, nested);
		// toJSON() can return undefined, which JSON would turn into null.
		if (encoded === undefined)
			assertDefinedArrayEntry(encoded, [...path, index]);
		entries[index] = encoded;
	}
	return entries;
}

/**
 * Encodes own enumerable fields, skipping unsafe keys and escaping records with
 * the reserved field.
 */
function encodeRecord(
	walk: EncodeWalk,
	value: object,
	schema: StandardSchemaV1 | undefined,
): unknown {
	const result: Record<string, unknown> = {};
	const fields = Object.entries(value);
	for (let index = 0; index < fields.length; index++) {
		const field = fields[index] as [string, unknown];
		const key = field[0];
		const entry = field[1];
		if (!isSafeObjectKey(key)) continue;
		const nested = getNestedSchema(schema, key);
		result[key] = isPlainScalar(entry)
			? entry
			: encodeNested(walk, entry, key, nested);
	}
	return escapeWireRecord(result);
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
 * @param decodeFunction - Creates the wrapper for each function reference
 * @param schema - The local schema of this value, which declares the checks of
 * the functions in it
 * @param path - The value's position, for error messages
 * @returns A decoded copy
 * @throws ForgeFrameError `VALIDATION` for a marker this version cannot read
 *
 * @internal
 */
export function decodeFromWire(
	value: unknown,
	decodeFunction: FunctionDecoder,
	schema?: StandardSchemaV1,
	path: readonly string[] = [],
): unknown {
	return isObjectRecord(value)
		? decodeObject(value, decodeFunction, schema, [...path])
		: value;
}

/** Decodes an array or a record. The walk reuses `path`, restoring it. */
function decodeObject(
	value: Record<string, unknown>,
	decodeFunction: FunctionDecoder,
	schema: StandardSchemaV1 | undefined,
	path: (string | number)[],
): unknown {
	const marker = Array.isArray(value) ? undefined : readWireMarker(value, path);
	if (marker?.type === "function" || marker?.type === "promise") {
		const wrapper = decodeFunction(marker.value, getFunctionChecks(schema));
		return marker.type === "function" ? wrapper : promiseFromFunction(wrapper);
	}
	if (marker?.type === "date" || marker?.type === "regexp") return marker.value;
	// A code of its own would make it one of ForgeFrame's errors.
	if (marker?.type === "error")
		return errorFromWire({ ...marker.value, code: undefined });

	const decodeEntry = (entry: unknown, key: string | number): unknown => {
		// Read for every entry, because another library's schema can be a Proxy.
		const nested = getNestedSchema(schema, key);
		if (!isObjectRecord(entry)) return entry;
		path.push(key);
		const decoded = decodeObject(entry, decodeFunction, nested, path);
		path.pop();
		return decoded;
	};
	if (Array.isArray(value)) {
		const entries: unknown[] = [];
		for (let index = 0; index < value.length; index++)
			entries.push(decodeEntry(value[index], index));
		return entries;
	}
	const source = marker?.value ?? value;
	const result: Record<string, unknown> = {};
	for (const key of Object.keys(source))
		if (isSafeObjectKey(key))
			result[key] = decodeEntry((source as Record<string, unknown>)[key], key);
	return result;
}

/**
 * Encodes a call's arguments. Trailing `undefined` ones are left out, and one
 * before another argument crosses as a marker, because JSON has no
 * `undefined`. An argument whose `toJSON()` gives `undefined` counts as one.
 *
 * @param schemas - The local schema of each argument
 * @internal
 */
export function encodeArguments(
	args: readonly unknown[],
	encodeFunction: FunctionEncoder,
	schemas: readonly StandardSchemaV1[] = [],
): unknown[] {
	const encoded = args.map((arg, index) =>
		encodeForWire(arg, encodeFunction, schemas[index], ["args", String(index)]),
	);
	while (encoded.length > 0 && encoded.at(-1) === undefined) encoded.pop();
	return encoded.map((arg) =>
		arg === undefined ? { [WIRE_TYPE_KEY]: "undefined" } : arg,
	);
}

/** Decodes the arguments {@link encodeArguments} encoded. @internal */
export function decodeArguments(
	args: readonly unknown[],
	decodeFunction: FunctionDecoder,
	schemas: readonly StandardSchemaV1[] = [],
): unknown[] {
	return args.map((arg, index) =>
		(arg as Record<string, unknown> | null)?.[WIRE_TYPE_KEY] === "undefined"
			? undefined
			: decodeFromWire(arg, decodeFunction, schemas[index], [
					"args",
					String(index),
				]),
	);
}
