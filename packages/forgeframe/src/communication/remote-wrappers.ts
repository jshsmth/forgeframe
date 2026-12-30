/**
 * @packageDocumentation
 * Functions that ForgeFrame made to stand for one in another window.
 */

import type { CallableFunction } from "./types";

/**
 * A relayed function's own failure (such as `CLOSED`) is ForgeFrame's, so it
 * keeps its code.
 * @internal
 */
export const remoteWrappers: WeakSet<CallableFunction> = new WeakSet();

/** Names a wrapper after the function it calls and records it as ForgeFrame's. */
export function registerRemoteWrapper(
	wrapper: CallableFunction,
	name: string,
): CallableFunction {
	Object.defineProperty(wrapper, "name", { value: name, configurable: true });
	remoteWrappers.add(wrapper);
	return wrapper;
}
