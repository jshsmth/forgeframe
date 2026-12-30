/**
 * @packageDocumentation
 * Gives a host's own default the form it would have, had the consumer sent it.
 *
 * @remarks
 * The host's types describe received props: every callback returns a promise
 * and follows its declared checks. A default comes from the host's own schema
 * instead, so without this step its callbacks would behave differently, and
 * only for a consumer that does not send the prop.
 */

import type { CallableFunction } from "../../communication/types";
import {
	createFunctionRef,
	decodeFromWire,
	encodeForWire,
} from "../../communication/value-codec";
import type { FunctionChecks } from "../../props/function-checks";
import type { StandardSchemaV1 } from "../../props/schema";

/** The wrappers of each default's function, so that it keeps its identity. */
const wrappers = new WeakMap<
	CallableFunction,
	Map<FunctionChecks | undefined, CallableFunction>
>();

/** Wraps a local function so that calls behave like calls to the consumer. */
function wrapLocalFunction(
	fn: CallableFunction,
	checks: FunctionChecks | undefined,
): CallableFunction {
	const known = wrappers.get(fn) ?? new Map();
	const existing = known.get(checks);
	if (existing) return existing;
	const wrapper = async (...args: unknown[]): Promise<unknown> => {
		if (!checks) return fn(...args);
		const result = await fn(...checks.checkArguments(args));
		return checks.checkResult(result);
	};
	Object.defineProperty(wrapper, "name", { value: fn.name });
	wrappers.set(fn, known.set(checks, wrapper));
	return wrapper;
}

/**
 * @throws ForgeFrameError `VALIDATION` for a value that no consumer could send
 * @internal
 */
export function receiveLocalDefault(
	value: unknown,
	schema: StandardSchemaV1,
	key: string,
): unknown {
	const functions: CallableFunction[] = [];
	const encoded = encodeForWire(
		value,
		(fn) => createFunctionRef(String(functions.push(fn) - 1), fn),
		schema,
		[key],
	);
	return decodeFromWire(
		encoded,
		({ id }, checks) =>
			wrapLocalFunction(functions[Number(id)] as CallableFunction, checks),
		schema,
	);
}
