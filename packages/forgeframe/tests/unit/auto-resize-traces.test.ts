import { afterEach, describe, expect, it, vi } from "vitest";
import { watchContentSize } from "@/core/host/auto-resize";
import { replay, SCENARIOS } from "../../bench/auto-resize/golden.mjs";
import traces from "./auto-resize-traces.json";

/** Puts the simulated browser in the place of jsdom for this test. */
const install = (globals: Record<string, unknown>) => {
	for (const [name, value] of Object.entries(globals))
		vi.stubGlobal(name, value);
	return watchContentSize;
};

// The recorded traces come from `bench/auto-resize/record.mjs`. The comparison of
// two versions over many more scenarios is `bench/auto-resize/run.mjs`.
describe("autoResize in a simulated browser", () => {
	// Not only before the next test, because the next file in this worker replaces
	// the window first.
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("has a recorded trace for each scenario", () => {
		expect(Object.keys(traces)).toEqual(SCENARIOS.map(({ name }) => name));
	});

	it.each(SCENARIOS)(
		"reports and warns as before, and does nothing once it stopped: $name",
		(scenario) => {
			const { late, ...digest } = replay(scenario, install);
			expect(late).toEqual([]);
			expect(digest).toEqual(traces[scenario.name as keyof typeof traces]);
		},
	);
});
