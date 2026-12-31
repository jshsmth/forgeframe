import { play } from "./scenarios.mjs";

const isLeak = (entry) => / left .*"(timers|frames)":[1-9]/.test(entry);
const isEnd = (entry) => entry.includes(" left ");
const timeOf = (entry) => Number.parseFloat(entry);

/**
 * What a watcher did after it was stopped, which should be nothing. It may still
 * end the measurement that the stop came from.
 */
export function listLateEntries(trace) {
	const stopAt = trace.findIndex(isEnd);
	return trace
		.slice(stopAt + 1)
		.filter((entry) =>
			/ (measure|style) /.test(entry)
				? timeOf(entry) > timeOf(trace[stopAt])
				: / (report|warn|error) /.test(entry),
		);
}

/**
 * From where on a version is held to the rule instead of to the baseline, or -1.
 *
 * @remarks
 * `a7b4301` goes on after `stop()` in two cases: when it forgot a timer or a frame
 * that was still waiting, and when the stop comes from inside a measurement. A
 * version may leave that timer, but then nothing may come of it.
 */
function findRuleStart(scenario, trace) {
	return trace.findIndex(scenario.stopsInside ? isEnd : isLeak);
}

/**
 * Plays a scenario with a version and compares its whole trace with the baseline's.
 *
 * @returns The first difference, or nothing when there is none
 */
export function compare(scenario, expected, install) {
	const actual = play(scenario, install);
	const ruleStart = findRuleStart(scenario, expected.trace);
	const until =
		ruleStart < 0
			? Math.max(expected.trace.length, actual.trace.length)
			: ruleStart + 1;
	for (let i = 0; i < until; i++)
		if (expected.trace[i] !== actual.trace[i])
			return { at: i, expected: expected.trace[i], actual: actual.trace[i] };
	// Reading the size of the window can make the browser lay out the page.
	if (ruleStart < 0 && actual.reads > expected.reads)
		return {
			at: until,
			expected: `at most ${expected.reads} reads of the window`,
			actual: `${actual.reads} reads`,
		};
	const [late] = ruleStart < 0 ? [] : listLateEntries(actual.trace);
	return late === undefined
		? undefined
		: { at: until, expected: "nothing after stop", actual: late };
}

/** Whether the baseline is not followed to the end in this scenario. */
export const isExempt = (scenario, { trace }) =>
	findRuleStart(scenario, trace) >= 0;
