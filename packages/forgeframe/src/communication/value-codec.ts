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
	isDate,
	isError,
	isNonArrayObject,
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
	path: readonly string[],
) => FunctionRef;

/** Turns a received reference into a callable wrapper. @internal */
export type FunctionDecoder = (
	ref: FunctionRef,
	checks: FunctionChecks | undefined,
) => CallableFunction;

/** One encoding walk: how functions encode, and where the walk is. */
interface EncodeWalk {
	encodeFunction: FunctionEncoder;
	/** Containers on the current path, for cycle detection. */
	ancestors: WeakSet<object>;
	/** The current value's position, for error messages. */
	path: string[];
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
	const walk = {
		encodeFunction,
		ancestors: new WeakSet<object>(),
		path: [...path],
	};
	return encodeValue(walk, value, "", schema);
}

/** Encodes one value; `key` is passed to its `toJSON()`. */
function encodeValue(
	walk: EncodeWalk,
	value: unknown,
	key: string,
	schema: StandardSchemaV1 | undefined,
): unknown {
	if (isObjectRecord(value)) assertReadable(value, walk.path);
	// Arrays keep their captured indexed entries, and values with a marker of
	// their own keep it. An error's own toJSON() could give away more than its
	// message. Other objects convert like JSON before encoding.
	if (
		!isNonArrayObject(value) ||
		isDate(value) ||
		isError(value) ||
		isPromise(value) ||
		isRegExp(value)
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
		return walk.encodeFunction(
			value as CallableFunction,
			getFunctionChecks(schema),
			walk.path,
		);
	}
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
				walk.path,
			),
			[WIRE_TYPE_KEY]: "promise",
		};
	assertSendable(value, walk.path);
	if (!isObjectRecord(value)) return value;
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
	const decodeNested = (entry: unknown, key: string): unknown =>
		decodeFromWire(entry, decodeFunction, getNestedSchema(schema, key), [
			...path,
			key,
		]);

	if (!isObjectRecord(value)) return value;
	if (Array.isArray(value))
		return value.map((item, index) => decodeNested(item, String(index)));

	const marker = readWireMarker(value, path);
	if (marker?.type === "function" || marker?.type === "promise") {
		const wrapper = decodeFunction(marker.value, getFunctionChecks(schema));
		return marker.type === "function" ? wrapper : promiseFromFunction(wrapper);
	}
	if (marker?.type === "date" || marker?.type === "regexp") return marker.value;
	// A code of its own would make it one of ForgeFrame's errors.
	if (marker?.type === "error")
		return errorFromWire({ ...marker.value, code: undefined });

	const result: Record<string, unknown> = {};
	for (const [key, entry] of Object.entries(marker?.value ?? value))
		if (isSafeObjectKey(key)) result[key] = decodeNested(entry, key);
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
