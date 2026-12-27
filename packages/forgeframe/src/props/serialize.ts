/**
 * @packageDocumentation
 * Props serialization module for cross-domain transfer.
 */

import {
	deserializeFunctions,
	type FunctionBridge,
	isSafeObjectKey,
	serializeFunctions,
} from "../communication/bridge";
import type { SerializedProps } from "./types";

/**
 * Serializes props for cross-domain transfer.
 *
 * @remarks
 * Every prop value is JSON-encoded through the function bridge: functions
 * become references, Dates become Date wrappers, and other values convert as
 * native JSON does. A prop whose root `toJSON()` returns `undefined` is omitted.
 *
 * @internal
 */
export function serializeProps<P extends Record<string, unknown>>(
	props: P,
	bridge: FunctionBridge,
): SerializedProps {
	const result: SerializedProps = {};

	for (const [key, value] of Object.entries(props)) {
		if (value === undefined) continue;

		const serializedValue = serializeFunctions(value, bridge);
		if (serializedValue !== undefined) result[key] = serializedValue;
	}

	return result;
}

/**
 * Deserializes props received from the consumer.
 *
 * @remarks
 * Function references are converted back to callable functions that
 * invoke the original via postMessage.
 *
 * @internal
 */
export function deserializeProps<P extends Record<string, unknown>>(
	serialized: SerializedProps,
	bridge: FunctionBridge,
	consumerWin: Window,
	consumerOrigin: string,
): P {
	const result = {} as P;

	for (const [key, value] of Object.entries(serialized)) {
		if (!isSafeObjectKey(key)) continue;

		(result as Record<string, unknown>)[key] = deserializeFunctions(
			value,
			bridge,
			consumerWin,
			consumerOrigin,
		);
	}

	return result;
}
