import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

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
