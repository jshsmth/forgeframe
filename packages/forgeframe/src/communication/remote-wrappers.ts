/**
 * @packageDocumentation
 * Functions that ForgeFrame made to stand for one in another window.
 */

import type { CallFunctions } from "./call-functions";
import type { CallableFunction } from "./types";

/**
 * Each wrapper, with the session whose functions in calls it belongs to, if
 * any. A relayed function's own failure (such as `CLOSED`) is ForgeFrame's, so
 * it keeps its code.
 * @internal
 */
export const remoteWrappers: WeakMap<
	CallableFunction,
	CallFunctions | undefined
> = new WeakMap();

/** Names a wrapper after the function it calls and records it as ForgeFrame's. */
export function registerRemoteWrapper(
	wrapper: CallableFunction,
	name: string,
): CallableFunction {
	Object.defineProperty(wrapper, "name", { value: name, configurable: true });
	remoteWrappers.set(wrapper, undefined);
	return wrapper;
}
