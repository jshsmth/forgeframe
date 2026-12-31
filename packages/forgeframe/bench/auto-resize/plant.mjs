/**
 * Plants every bug of `bugs.mjs` and checks that the scenarios catch it.
 *
 *   node packages/forgeframe/bench/auto-resize/plant.mjs packages/forgeframe
 *
 * The argument is a package directory, a file, or `git:<ref>`. `--seeds=<number>`
 * sets how many random scenarios a bug may survive before it counts as missed.
 */
import process from "node:process";
import { isMainThread } from "node:worker_threads";
import { BUGS } from "./bugs.mjs";
import { cases } from "./cases.mjs";
import { compare } from "./compare.mjs";
import { runAll, serve } from "./pool.mjs";
import { play } from "./scenarios.mjs";
import { readSource } from "./sources.mjs";
import { compile, load } from "./versions.mjs";

let baseline;
/** The results without a bug for the first scenarios, which every bug starts with. */
const known = [];
const ENOUGH = 1000;

serve(async ({ location, index, seeds }) => {
	baseline ??= await load(location);
	const [name, there, instead] = BUGS[index];
	const source = readSource(location);
	const count = source.split(there).length - 1;
	if (count !== 1) return { name, broken: `its text is there ${count} times` };
	const install = await compile(
		source.replace(there, () => instead),
		readSource(location, "content-size.ts"),
	);
	let caught = 0;
	let first;
	let played = 0;
	for (const scenario of cases(seeds)) {
		const expected = known[played] ?? play(scenario, baseline);
		if (played < ENOUGH) known[played] = expected;
		played++;
		let difference;
		try {
			difference = compare(scenario, expected, install);
		} catch (error) {
			difference = { actual: error.message };
		}
		if (!difference) continue;
		caught++;
		first ??= { by: scenario.name ?? `seed ${scenario.seed}`, difference };
		// The rate says how well a bug is covered, once enough were played.
		if (played >= ENOUGH) break;
	}
	return { name, caught, played, first };
});

if (isMainThread) {
	const args = process.argv.slice(2);
	const location = args.find((arg) => !arg.startsWith("--"));
	const seeds = Number(
		args.find((arg) => arg.startsWith("--seeds="))?.slice(8) ?? 40_000,
	);
	const jobs = BUGS.map((_, index) => ({ location, index, seeds }));
	const results = await runAll(import.meta.filename, jobs);
	let failed = 0;
	for (const { name, caught, played, first, broken } of results) {
		if (!caught) failed++;
		console.log(
			`${caught ? "caught  " : "MISSED  "} ${name}: ${
				broken ??
				`${caught} of ${played}${first ? `, first by ${first.by}` : ""}`
			}`,
		);
	}
	console.log(`${results.length} bugs, ${results.length - failed} caught.`);
	process.exitCode = failed > 0 ? 1 : 0;
}
