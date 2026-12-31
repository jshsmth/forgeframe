/**
 * @packageDocumentation
 * Promises as values. One crosses as a function that the other window calls
 * once, so it follows the rules of functions for checks, limits and lifetime.
 */

import { ForgeFrameError } from "../errors";
import { isInstance } from "../utils/error";
import { remoteWrappers } from "./remote-wrappers";
import type { CallableFunction } from "./types";

/** The function that stands for each promise this window sent. */
const sources = new WeakMap<Promise<unknown>, CallableFunction>();
/** The promise that each received function gave. */
const promises = new WeakMap<CallableFunction, Promise<unknown>>();
/**
 * The function behind each received promise. Whoever holds the promise holds
 * the function, so sending it again gives the same promise.
 */
const origins = new WeakMap<Promise<unknown>, CallableFunction>();

/** Returns the function that stands for a promise. @internal */
export function promiseToFunction(promise: Promise<unknown>): CallableFunction {
	let source = sources.get(promise);
	if (!source) {
		source = () => promise;
		sources.set(promise, source);
		const origin = origins.get(promise);
		if (origin) remoteWrappers.set(source, remoteWrappers.get(origin));
	}
	return source;
}

/** Returns the promise a received function stands for. @internal */
export function promiseFromFunction(
	wrapper: CallableFunction,
): Promise<unknown> {
	let promise = promises.get(wrapper);
	if (!promise) {
		promise = wrapper() as Promise<unknown>;
		promises.set(wrapper, promise);
		origins.set(promise, wrapper);
		// The app can look at the promise late, or never. A window that did not
		// answer can still send the promise again, and it is then asked again.
		promise.catch((error) => {
			if (isInstance(error, ForgeFrameError) && error.code === "CLOSED")
				promises.delete(wrapper);
		});
	}
	return promise;
}
