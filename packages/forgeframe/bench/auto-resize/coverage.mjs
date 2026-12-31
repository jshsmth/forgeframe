/**
 * Counts how often each promise of the watcher is put to the test, from the
 * traces of the baseline. A count of zero means that the scenarios prove nothing
 * about it.
 */
const has = (trace, text) => trace.some((entry) => entry.includes(text));
const count = (trace, text) =>
	trace.filter((entry) => entry.includes(text)).length;
const does = (scenario, name) =>
	scenario.steps.some((step) => step.includes(name));
const patches = (scenario, key, value) =>
	scenario.steps.some((step) =>
		step.some((part) => part !== null && part?.[key] === value),
	);

/** The first time at which the same size is reported twice in a row. */
const repeats = (trace) => {
	const sizes = trace
		.filter((entry) => entry.includes(" report "))
		.map((entry) => entry.split(" report ")[1]);
	return sizes.some((size, index) => size === sizes[index - 1]);
};

const CHECKS = {
	"reports for the height only": ({ options }, { trace }) =>
		!options.width && has(trace, " report "),
	"reports for the width only": ({ options }, { trace }) =>
		!options.height && has(trace, " report "),
	"reports for both sides": ({ options }, { trace }) =>
		options.height && options.width && has(trace, " report "),
	"four reports or more": (_, { trace }) => count(trace, " report ") >= 4,
	"stops at a loop": (_, { trace }) => has(trace, "stopped"),
	"hides or empties a page that loops": (scenario, { trace }) =>
		(patches(scenario, "isHidden", true) ||
			patches(scenario, "isEmpty", true) ||
			does(scenario, "blink")) &&
		count(trace, " report ") >= 5,
	"sends a failed size again": (scenario, { trace }) =>
		(scenario.consumer.fails || patches(scenario, "fails", true)) &&
		repeats(trace),
	"has scroll bars while it follows the width": (scenario, { trace }) =>
		scenario.options.width &&
		!scenario.settings.overlayBars &&
		has(trace, "measure bars"),
	"replaces the followed element": (_, { trace }) =>
		has(trace, "measure card1") && has(trace, "measure card2"),
	"loses the page as the followed element": (scenario) =>
		scenario.options.element === "html.on" && does(scenario, "off"),
	"warns about a missing element": (_, { trace }) => has(trace, "no element"),
	"stays busy without a new size": (scenario) =>
		scenario.steps.some(([, name, times]) => name === "repeat" && times > 40),
	"has fonts that come late": (scenario) =>
		scenario.options.width && does(scenario, "fonts"),
	"ends a transition or an animation": (scenario) =>
		scenario.options.width &&
		(does(scenario, "transitionend") || does(scenario, "animationend")),
	"loads an image": (scenario) =>
		scenario.options.width && does(scenario, "load"),
	"stops before a report is answered": (scenario, { trace }) => {
		const stopAt = trace.findIndex((entry) => entry.includes(" left "));
		const last = trace
			.slice(0, stopAt)
			.findLast((entry) => entry.includes(" report "));
		return (
			last !== undefined &&
			Number.parseInt(trace[stopAt], 10) - Number.parseInt(last, 10) <
				(scenario.consumer.answerMs ?? 0)
		);
	},
	"cannot measure for a while": (_, { trace }) => has(trace, " error "),
};

export function createCoverage() {
	const counts = Object.fromEntries(
		Object.keys(CHECKS).map((name) => [name, 0]),
	);
	return {
		counts,
		add(scenario, result) {
			for (const [name, check] of Object.entries(CHECKS))
				if (check(scenario, result)) counts[name]++;
		},
	};
}
