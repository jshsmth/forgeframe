import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { expect, vi } from "vitest";

setFlagsFromString("--expose-gc");
const gc: () => void = runInNewContext("gc");

/**
 * Collects garbage and runs the finalizers it schedules, which need a task of
 * their own, as does the message that a finalizer posts.
 */
export async function collectGarbage(): Promise<void> {
	for (let pass = 0; pass < 4; pass++) {
		await new Promise((resolve) => setTimeout(resolve, 5));
		gc();
	}
	await new Promise((resolve) => setTimeout(resolve, 5));
}

/** Nothing limits how long a busy machine needs for a collection. */
export const COLLECTION_TIMEOUT_MS = 15_000;

/** Creates a function that only the returned weak reference knows about. */
export function weakFunction<T>(use: (fn: () => string) => T): {
	ref: WeakRef<() => string>;
	used: T;
} {
	const fn = () => "called";
	return { ref: new WeakRef(fn), used: use(fn) };
}

/**
 * Waits until nothing holds the values. A collection takes a few passes, and
 * each one is slow on a busy machine. A value that is still held never passes.
 */
export async function expectCollected(
	...refs: (WeakRef<object> | undefined)[]
): Promise<void> {
	expect(refs).not.toContain(undefined);
	await vi.waitFor(async () => {
		await collectGarbage();
		expect(refs.map((ref) => ref?.deref())).toEqual(refs.map(() => undefined));
	}, COLLECTION_TIMEOUT_MS);
}
