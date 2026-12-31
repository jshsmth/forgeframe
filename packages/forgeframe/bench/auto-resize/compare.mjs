import { play } from "./scenarios.mjs";

export const NOTHING_LEFT = ` left ${JSON.stringify({ timers: 0, frames: 0, listeners: 0, observers: 0 })}`;
export const isLeak = (entry) =>
	entry.includes(" left {") && !entry.endsWith(NOTHING_LEFT);

/**
 * From where on a version is held to the rule instead of to the baseline, or -1.
 *
 * @remarks
 * The baseline breaks the rule in two ways that a version must not copy. It can
 * forget a timer that is still running, which `stop()` then leaves behind. And it
 * goes on after a `stop()` that comes from inside a measurement. There a version
 * may end that measurement, with the report that follows at once, as it did.
 */
export function findRuleStart(scenario, trace) {
	if (!scenario.stopsInside) return trace.findIndex(isLeak);
	const time = trace.find((entry) => entry.includes(" left ")).split(" ")[0];
	return trace.findLastIndex((entry) => entry.startsWith(`${time} `)) + 1;
}

/**
 * Plays a scenario with a version and compares its whole trace with the baseline's.
 *
 * @remarks
 * Where the baseline goes on after `stop()`, see `findRuleStart`, the version is
 * held to the rule instead: nothing is left, and nothing happens.
 *
 * @param mayLeak - Whether the version may have that defect too, as the baseline has
 * @returns The first difference, or nothing when there is none
 */
export function compare(scenario, expected, install, mayLeak = false) {
	const actual = play(scenario, install);
	const leakAt = findRuleStart(scenario, expected.trace);
	const until = leakAt < 0 ? expected.trace.length : leakAt;
	const length = Math.max(until, leakAt < 0 ? actual.trace.length : until);
	for (let i = 0; i < length; i++)
		if (expected.trace[i] !== actual.trace[i])
			return { at: i, expected: expected.trace[i], actual: actual.trace[i] };
	// Reading the size of the window can make the browser lay out the page.
	if (leakAt < 0 && actual.reads > expected.reads)
		return {
			at: length,
			expected: `at most ${expected.reads} reads of the window`,
			actual: `${actual.reads} reads`,
		};
	if (mayLeak) return undefined;
	for (let i = until; i < actual.trace.length; i++)
		if (!actual.trace[i].endsWith(NOTHING_LEFT))
			return { at: i, expected: "nothing after stop", actual: actual.trace[i] };
	return undefined;
}

/** Whether the baseline itself leaves something behind in this scenario. */
export const leaks = ({ trace }) => trace.some(isLeak);
