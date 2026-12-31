/**
 * @packageDocumentation
 * Props serialization module for cross-domain transfer.
 */

import {
	deserializeFunctions,
	type FunctionBridge,
	serializeFunctions,
} from "../communication/bridge";
import { isSafeObjectKey } from "../communication/value-codec";
import { getPropSchema } from "./normalize";
import type { SerializedProps } from "./types";

/**
 * Serializes props for cross-domain transfer.
 *
 * @remarks
 * Every prop value goes through `encodeForWire()`. A prop whose root
 * `toJSON()` returns `undefined` is omitted.
 * `definitions` supplies the call checks of functions in the props.
 *
 * @internal
 */
export function serializeProps<P extends Record<string, unknown>>(
	props: P,
	bridge: FunctionBridge,
	definitions: object = {},
): SerializedProps {
	const result: SerializedProps = {};

	for (const [key, value] of Object.entries(props)) {
		const serializedValue = serializeFunctions(
			value,
			bridge,
			getPropSchema(definitions, key),
			[key],
		);
		if (serializedValue !== undefined) result[key] = serializedValue;
	}

	return result;
}

/**
 * Deserializes props received from the consumer.
 *
 * @remarks
 * Function references are converted back to callable functions that
 * invoke the original via postMessage. `definitions` supplies their call checks.
 *
 * @internal
 */
export function deserializeProps(
	serialized: SerializedProps,
	bridge: FunctionBridge,
	consumerWin: Window,
	consumerOrigin: string,
	definitions: object = {},
): Record<string, unknown> {
	const result: Record<string, unknown> = {};

	for (const [key, value] of Object.entries(serialized)) {
		if (!isSafeObjectKey(key)) continue;

		result[key] = deserializeFunctions(
			value,
			bridge,
			consumerWin,
			consumerOrigin,
			getPropSchema(definitions, key),
			[key],
		);
	}

	return result;
}
