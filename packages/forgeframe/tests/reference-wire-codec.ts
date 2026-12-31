/**
 * The wire codec of 3.0.0, as the plain walk it was. It defines what a message
 * holds and what user code runs, in which order; the codec in `src` does the
 * same faster. `unit/wire-codec-reference.test.ts` compares the two.
 *
 * Do not optimize it. Change it only together with a rule of the codec.
 */

import {
	promiseFromFunction,
	promiseToFunction,
} from "@/communication/promise-values";
import type { CallableFunction } from "@/communication/types";
import {
	type FunctionDecoder,
	type FunctionEncoder,
	isSafeObjectKey,
} from "@/communication/value-codec";
import {
	applicationWireError,
	errorFromWire,
} from "@/communication/wire-error";
import { ForgeFrameError } from "@/errors";
import { getFunctionChecks, getNestedSchema } from "@/props/function-checks";
import type { StandardSchemaV1 } from "@/props/schema";
import {
	isDate,
	isError,
	isNonArrayObject,
	isObjectRecord,
	isPromise,
	isRegExp,
} from "@/utils/realm-values";
import {
	assertDefinedArrayEntry,
	assertReadable,
	assertSendable,
	encodePattern,
	escapeWireRecord,
	isRawJsonValue,
	readWireMarker,
	toJsonValue,
	WIRE_TYPE_KEY,
} from "@/utils/wire-value";

/** Checks that a value can cross, without running custom JSON encoders. */
export function assertAdmissible(
	value: unknown,
	path: string[] = [],
	seen: WeakSet<object> = new WeakSet<object>(),
): void {
	if (!isObjectRecord(value)) {
		assertSendable(value, path);
		return;
	}
	if (seen.has(value)) return;
	assertReadable(value, path);
	if (isDate(value) || isError(value) || isPromise(value) || isRegExp(value))
		return;
	// Encoded values are checked during delivery after their encoder runs. Arrays
	// are walked, as the JSON bridge never converts them through `toJSON()`.
	if (!Array.isArray(value) && hasJsonEncoder(value)) return;
	assertSendable(value, path);
	seen.add(value);
	if (Array.isArray(value)) {
		for (let index = 0; index < value.length; index++) {
			path.push(String(index));
			assertDefinedArrayEntry(value[index], path);
			assertAdmissible(value[index], path, seen);
			path.pop();
		}
		return;
	}
	for (const [key, entry] of Object.entries(value)) {
		// Bridge encoding omits this field, so it cannot change a delivered array.
		if (key === "__proto__") continue;
		path.push(key);
		assertAdmissible(entry, path, seen);
		path.pop();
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

/** One encoding walk: how functions encode, and where the walk is. */
interface EncodeWalk {
	encodeFunction: FunctionEncoder;
	/** Containers on the current path, for cycle detection. */
	ancestors: WeakSet<object>;
	/** The current value's position, for error messages. */
	path: string[];
}

/** Encodes a value for the other window. */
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
			),
			[WIRE_TYPE_KEY]: "promise",
		};
	assertSendable(value, walk.path);
	if (!isObjectRecord(value)) return value;
	// Arrays are checked first: they never carry the Date brand.
	if (Array.isArray(value)) return encodeArray(walk, value, schema);
	if (isDate(value))
		return {
			[WIRE_TYPE_KEY]: "date",
			__forgeframe_wire_value__: Number.isNaN(
				Date.prototype.getTime.call(value),
			)
				? null
				: Date.prototype.toISOString.call(value),
		};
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

/** Decodes a value the other window encoded. */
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

/** Encodes a call's arguments. */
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

/** Decodes a call's arguments. */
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
