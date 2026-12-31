/**
 * Compares versions of `core/host/auto-resize.ts` with a baseline, event by event.
 *
 *   node packages/forgeframe/bench/auto-resize/run.mjs base=git:a7b4301 new=packages/forgeframe
 *
 * Each argument is a label and a package directory, a file, or `git:<ref>`. The
 * first is the baseline. `--seeds=<number>` sets how many random scenarios are
 * played after the named ones. Every version sees the same ones.
 *
 * A version that differs in one of them is disqualified: in a report, its time,
 * a measurement, a warning, or in what is left after it stopped. The simplest of
 * the others wins, by the score of `metrics.mjs`.
 */
import process from "node:process";
import { isMainThread } from "node:worker_threads";
import { cases, NAMED } from "./cases.mjs";
import { compare, leaks } from "./compare.mjs";
import { createCoverage } from "./coverage.mjs";
import { measureComplexity, printComplexity } from "./metrics.mjs";
import { runAll, serve } from "./pool.mjs";
import { play } from "./scenarios.mjs";
import { readSource } from "./sources.mjs";
import { load } from "./versions.mjs";

const CHUNK = 1000;
const loaded = new Map();
const get = (location) => {
	if (!loaded.has(location)) loaded.set(location, load(location));
	return loaded.get(location);
};

serve(async ({ base, versions, from, to }) => {
	const baseline = await get(base);
	const installs = await Promise.all(versions.map(get));
	const coverage = createCoverage();
	const result = { played: 0, leaks: 0, failures: [], reads: [] };
	for (const scenario of cases(to, from)) {
		const expected = play(scenario, baseline);
		result.played++;
		if (leaks(expected)) result.leaks++;
		coverage.add(scenario, expected);
		installs.forEach((install, index) => {
			const difference = compare(scenario, expected, install);
			if (difference) result.failures.push({ index, scenario, difference });
		});
	}
	return { ...result, coverage: coverage.counts };
});

if (isMainThread) {
	const args = process.argv.slice(2);
	const seeds = Number(
		args.find((arg) => arg.startsWith("--seeds="))?.slice(8) ?? 100_000,
	);
	const entries = args
		.filter((arg) => !arg.startsWith("--"))
		.map((arg) => arg.split(/=(.*)/s));
	const [[baseLabel, base], ...contenders] = entries;
	const versions = contenders.map(([, location]) => location);
	const jobs = [];
	for (let from = 0; from < seeds; from += CHUNK)
		jobs.push({ base, versions, from, to: Math.min(seeds, from + CHUNK) });
	const results = await runAll(import.meta.filename, jobs);
	const sum = (pick) =>
		results.reduce((total, result) => total + pick(result), 0);
	console.log(
		`Played ${sum((r) => r.played)} scenarios (${NAMED.length} named, ${seeds} random) with ${baseLabel} and ${contenders.length} others.`,
	);
	console.log(
		`${baseLabel} leaves a timer or a frame behind in ${sum((r) => r.leaks)} of them. The others must not.`,
	);
	const coverage = {};
	for (const result of results)
		for (const [name, count] of Object.entries(result.coverage))
			coverage[name] = (coverage[name] ?? 0) + count;
	console.log("\nScenarios in which the baseline does this:");
	for (const [name, count] of Object.entries(coverage))
		console.log(`  ${String(count).padStart(7)}  ${name}`);
	const missed = Object.keys(coverage).filter((name) => coverage[name] === 0);
	console.log("\nDifferences:");
	const exact = [];
	contenders.forEach(([label], index) => {
		const failures = results
			.flatMap((result) => result.failures)
			.filter((failure) => failure.index === index);
		console.log(
			`  ${label.padEnd(8)} ${failures.length} ${failures.length ? "DISQUALIFIED" : "exact"}`,
		);
		if (failures.length === 0) exact.push(label);
		for (const { scenario, difference } of failures.slice(0, 3))
			console.log(
				`    ${scenario.name ?? `seed ${scenario.seed}`}, entry ${difference.at}\n      expected ${difference.expected}\n      actual   ${difference.actual}`,
			);
	});
	console.log();
	const rows = {};
	for (const [label, location] of entries)
		rows[label] = await measureComplexity(readSource(location));
	const scores = printComplexity(rows);
	const [winner] = exact.toSorted((a, b) => scores[a] - scores[b]);
	console.log(
		winner ? `\nSimplest exact version: ${winner}` : "\nNo version is exact.",
	);
	if (missed.length > 0) console.log(`Never happened: ${missed.join(", ")}`);
	process.exitCode =
		exact.length === contenders.length && missed.length === 0 ? 0 : 1;
}
