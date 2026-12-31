/**
 * The small version of the comparison, for the unit tests. It needs no old
 * source: `record.mjs` kept what the baseline did in these scenarios.
 */
import { NAMED } from "./cases.mjs";
import { findRuleStart, NOTHING_LEFT } from "./compare.mjs";
import { createScenario, play } from "./scenarios.mjs";

/** With the named cases, these catch all but three of the planted bugs. */
const SEEDS = [130, 213, 262, 430, 668, 0, 1, 2, 3, 4, 5, 6, 7];

export const SCENARIOS = [
	...NAMED,
	...SEEDS.map((seed) => ({ ...createScenario(seed), name: `seed ${seed}` })),
];

/**
 * Plays a scenario and keeps what the consumer and the user notice of it, with
 * the times, and how often the page was measured. The steps of one measurement
 * are left out, because they belong to `content-size.ts`.
 */
export function replay(scenario, install) {
	return digest(play(scenario, install).trace);
}

/**
 * The same for the baseline. Where that goes on after `stop()`, this has what a
 * watcher should do: it leaves nothing, and nothing happens.
 */
export function record(scenario, install) {
	const { trace } = play(scenario, install);
	const leakAt = findRuleStart(scenario, trace);
	if (leakAt < 0) return digest(trace);
	// Without what follows a warning that should not have come.
	const ends = trace
		.slice(leakAt)
		.filter(
			(entry, index, rest) =>
				entry.includes(" left ") && !rest[index - 1]?.includes(" warn "),
		);
	return digest([
		...trace.slice(0, leakAt),
		...ends.map((entry) => entry.split(" ")[0] + NOTHING_LEFT),
	]);
}

function digest(trace) {
	const times = trace
		.filter((entry) => entry.includes(" measure "))
		.map((entry) => entry.split(" ")[0]);
	return {
		measured: new Set(times).size,
		entries: trace.filter((entry) =>
			/^\S+ (report|warn|left|error|clears|cancels) /.test(entry),
		),
	};
}
