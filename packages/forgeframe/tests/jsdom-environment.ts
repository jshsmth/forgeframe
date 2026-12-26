import type { Environment } from "vitest/runtime";
import { builtinEnvironments } from "vitest/runtime";

const { jsdom } = builtinEnvironments;

declare global {
	/** Replaces the worker's jsdom window. Absent in Node-environment suites. */
	var resetJsdomWindow: (() => Promise<void>) | undefined;
}

/**
 * Vitest's jsdom environment, plus a hook that swaps in a new window.
 *
 * @remarks
 * With `isolate: false` Vitest creates one window per worker, so listeners and
 * DOM state would leak from file to file. `setup.ts` calls the hook before
 * each file; loading jsdom itself, the slow part, still happens once.
 */
export default {
	...jsdom,
	name: "jsdom-per-file",
	async setup(global, options) {
		let current = await jsdom.setup(global, options);
		globalThis.resetJsdomWindow = async () => {
			await current.teardown(global);
			current = await jsdom.setup(global, options);
		};
		return {
			async teardown() {
				globalThis.resetJsdomWindow = undefined;
				await current.teardown(global);
			},
		};
	},
} satisfies Environment;
