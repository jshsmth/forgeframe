/**
 * The small version of the comparison, for the unit tests. It needs no old
 * source: `record.mjs` kept what the watcher did in these scenarios.
 */
import { NAMED } from "./cases.mjs";
import { listLateEntries } from "./compare.mjs";
import { createScenario, play } from "./scenarios.mjs";

/** Five that caught mistakes the named cases missed, and a few more. */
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
	const { trace } = play(scenario, install);
	const times = trace
		.filter((entry) => entry.includes(" measure "))
		.map((entry) => entry.split(" ")[0]);
	return {
		late: listLateEntries(trace),
		measured: new Set(times).size,
		entries: trace.filter((entry) =>
			/^\S+ (report|warn|left|error|clears|cancels) /.test(entry),
		),
	};
}
