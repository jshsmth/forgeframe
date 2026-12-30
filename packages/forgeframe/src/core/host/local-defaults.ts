/**
 * @packageDocumentation
 * Gives the callbacks of a host's own default the form that sent ones have.
 *
 * @remarks
 * The host's types describe received props: every callback returns a promise
 * and follows its declared checks. A default comes from the host's own schema
 * instead, so without this step its callbacks would behave differently, and
 * only for a consumer that does not send the prop.
 */

import type { CallableFunction } from "../../communication/types";
import { isSafeObjectKey } from "../../communication/value-codec";
import {
	type FunctionChecks,
	getFunctionChecks,
	getNestedSchema,
} from "../../props/function-checks";
import type { StandardSchemaV1 } from "../../props/schema";
import { isPlainObject } from "../../utils/realm-values";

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
 * Copies the arrays and plain objects of a default with its functions wrapped.
 * Every other value, such as a `Map`, stays as it is, because it never crosses.
 * @internal
 */
export function receiveLocalDefault(
	value: unknown,
	schema: StandardSchemaV1 | undefined,
): unknown {
	// One copy per container and schema keeps cyclic and shared values intact.
	const copies = new Map<unknown, Map<unknown, unknown>>();
	const receive = (
		current: unknown,
		currentSchema: StandardSchemaV1 | undefined,
	): unknown => {
		if (typeof current === "function")
			return wrapLocalFunction(
				current as CallableFunction,
				getFunctionChecks(currentSchema),
			);
		if (!Array.isArray(current) && !isPlainObject(current)) return current;
		const known = copies.get(current) ?? new Map<unknown, unknown>();
		if (known.has(currentSchema)) return known.get(currentSchema);
		const copy = Array.isArray(current) ? [...current] : { ...current };
		copies.set(current, known.set(currentSchema, copy));
		for (const [key, entry] of Object.entries(current))
			if (isSafeObjectKey(key))
				Reflect.set(
					copy,
					key,
					receive(entry, getNestedSchema(currentSchema, key)),
				);
		return copy;
	};
	return receive(value, schema);
}
