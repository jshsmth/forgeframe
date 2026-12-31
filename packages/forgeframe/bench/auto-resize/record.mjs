/**
 * Writes down what a version does in the scenarios of `golden.mjs`, for
 * `tests/unit/auto-resize-traces.test.ts`.
 *
 *   node packages/forgeframe/bench/auto-resize/record.mjs packages/forgeframe
 *
 * Run it after a change of the scenarios, or of what the watcher should do. Then
 * read the diff of the traces: each line is something that a user can notice.
 */
import { writeFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { replay, SCENARIOS } from "./golden.mjs";
import { load } from "./versions.mjs";

const TRACES = "../../tests/unit/auto-resize-traces.json";

const install = await load(process.argv[2] ?? "packages/forgeframe");
/** Without what comes after the stop, for which the test has a rule. */
const summarize = (scenario) => {
	const { measured, entries } = replay(scenario, install);
	return { measured, entries };
};
const traces = Object.fromEntries(
	SCENARIOS.map((scenario) => [scenario.name, summarize(scenario)]),
);
writeFileSync(
	fileURLToPath(new URL(TRACES, import.meta.url)),
	`${JSON.stringify(traces, null, "\t")}\n`,
);
console.log(`Recorded ${SCENARIOS.length} scenarios.`);
