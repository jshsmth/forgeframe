/**
 * Compares versions of the library with a baseline: every behavior first, then
 * latency and allocated memory. `run.mjs` and `run-wire.mjs` each describe one
 * suite.
 *
 * Each command-line argument is a label and a package directory, or
 * `git:<ref>`. The first is the baseline. A contender that differs from it in
 * any case is disqualified; the best mean speedup among the others wins.
 */
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { build } from "vite";

const ROUNDS = 3;
const exec = promisify(execFile);
const here = import.meta.dirname;
/** Where each version is built, as `<label>/lib.mjs`. */
export const out = mkdtempSync(join(tmpdir(), "bench-"));
const entries = process.argv
	.slice(2)
	.filter((arg) => !arg.startsWith("--"))
	.map((arg) => arg.split(/=(.*)/s));
export const labels = entries.map(([label]) => label);
const [base, ...contenders] = labels;
/** What one suite compares; see {@link compare}. */
let suite;

/** Extracts `git:<ref>` sources, so the baseline needs no second checkout. */
function sourceOf(label, location) {
	if (!location.startsWith("git:")) return resolve(location, "src");
	const target = join(out, `${label}-source`);
	mkdirSync(target);
	const archive = execFileSync(
		"git",
		["archive", location.slice(4), "packages/forgeframe/src"],
		{ cwd: resolve(here, "../../.."), maxBuffer: 1e9 },
	);
	execFileSync("tar", ["-x", "--strip-components=2", "-C", target], {
		input: archive,
	});
	return join(target, "src");
}

async function bundle(exports, [label, location]) {
	const src = sourceOf(label, location);
	const dir = join(out, label);
	mkdirSync(dir);
	const entry = join(dir, "entry.ts");
	writeFileSync(
		entry,
		Object.entries(exports)
			.map(([module, names]) => `export ${names} from "${src}/${module}";`)
			.join("\n"),
	);
	await build({
		configFile: false,
		logLevel: "error",
		define: { __FORGEFRAME_VERSION__: '"0"' },
		build: {
			outDir: dir,
			emptyOutDir: false,
			minify: false,
			target: "es2022",
			lib: { entry, formats: ["es"], fileName: () => "lib.mjs" },
		},
	});
}

/** Builds every version, with what each source module exports to the suite. */
export const bundleAll = (exports) =>
	Promise.all(entries.map((entry) => bundle(exports, entry)));

const node = async (flags, file, ...args) =>
	JSON.parse(
		(
			await exec("node", [...flags, join(here, file), out, ...args], {
				maxBuffer: 1e8,
			})
		).stdout,
	);
const measure = (label, mode) =>
	node(
		["--expose-gc", "--max-semi-space-size=256"],
		suite.workloads,
		label,
		mode,
	);
export const median = (values) =>
	values.toSorted((a, b) => a - b)[values.length >> 1];

/** Runs the property suite in four processes and adds up their counts. */
async function checkProperties(label) {
	const parts = await Promise.all(
		[0, 1, 2, 3].map((i) =>
			node(
				["--stack-size=2000"],
				suite.properties,
				base,
				label,
				`${(i * suite.seeds) / 4}`,
				`${((i + 1) * suite.seeds) / 4}`,
			),
		),
	);
	const total = {};
	for (const { stats } of parts)
		for (const [key, value] of Object.entries(stats))
			if (key !== "name") total[key] = (total[key] ?? 0) + value;
	const failures = parts.flatMap((part) => part.failures);
	return {
		...total,
		failures,
		exact: total.randomFail + total.edgeFail + total.invariantFail === 0,
	};
}

/**
 * Runs one suite on the versions that the command line names.
 *
 * @param {object} options
 * @param {Record<string, string>} options.exports What each source module exports to the suite
 * @param {string} options.properties The script that compares behavior
 * @param {string} options.workloads The script that measures; its first workload is the headline
 * @param {number} options.seeds How many random cases to compare
 * @param {string} options.compared What the property run compares, for the report
 * @param {string} options.invariant What the property run checks without the baseline
 */
export async function compare(options) {
	suite = options;
	await bundleAll(suite.exports);

	console.log(`PROPERTIES against "${base}" (${suite.compared})`);
	const properties = {};
	for (const label of contenders) {
		const p = await checkProperties(label);
		properties[label] = p;
		console.log(
			`  ${label.padEnd(10)} random ${p.randomFail}/${p.random} differ | edge cases ${p.edgeFail}/${p.edge} differ (${((100 * p.edgeFail) / p.edge).toFixed(1)}%) | ${suite.invariant} ${p.invariantFail} broken | baseline accepts ${p.accepted}, rejects ${p.rejected}`,
		);
		for (const failure of process.env.VERBOSE ? p.failures : [])
			console.log(failure);
	}

	const memory = Object.fromEntries(
		await Promise.all(
			labels.map(async (label) => [label, await measure(label, "memory")]),
		),
	);
	// One process at a time, taking turns, so that no contender gets a quieter machine.
	const latency = Object.fromEntries(labels.map((label) => [label, []]));
	for (let round = 0; round < ROUNDS; round++)
		for (const label of labels)
			latency[label].push(await measure(label, "latency"));

	const workloads = Object.keys(memory[base]);
	const p50 = (label, workload) =>
		median(latency[label].map((run) => run[workload].p50));
	const speedup = (label, workload) =>
		p50(base, workload) / p50(label, workload);
	const mean = (label) =>
		Math.exp(
			workloads.reduce(
				(sum, workload) => sum + Math.log(speedup(label, workload)),
				0,
			) / workloads.length,
		);
	const mb = (bytes) => (bytes / 2 ** 20).toFixed(2);

	console.log(
		`\nLATENCY p50 in ms (median of ${ROUNDS} interleaved processes) and MEMORY allocated per operation in MiB`,
	);
	console.log(
		"  " +
			[
				"workload".padEnd(30),
				`${base} ms`.padStart(9),
				"MiB".padStart(7),
				...contenders.map(
					(label) =>
						`${label} ms`.padStart(10) +
						"MiB".padStart(7) +
						"faster".padStart(8),
				),
			].join(""),
	);
	for (const workload of workloads)
		console.log(
			"  " +
				[
					workload.padEnd(30),
					p50(base, workload).toFixed(2).padStart(9),
					mb(memory[base][workload].bytes).padStart(7),
					...contenders.map(
						(label) =>
							p50(label, workload).toFixed(2).padStart(10) +
							mb(memory[label][workload].bytes).padStart(7) +
							`${speedup(label, workload).toFixed(1)}x`.padStart(8),
					),
				].join(""),
		);
	console.log(
		`  ${"geometric mean".padEnd(46)}${contenders.map((label) => `${mean(label).toFixed(1)}x`.padStart(25)).join("")}`,
	);

	const headline = workloads[0];
	const winner = contenders
		.filter((label) => properties[label].exact)
		.toSorted((a, b) => mean(b) - mean(a))[0];
	if (winner) {
		const runs = (label) => latency[label].map((run) => run[headline].p50);
		const worst = Math.min(...runs(base)) / Math.max(...runs(winner));
		console.log(
			`\nWINNER ${winner}: "${headline}" is ${speedup(winner, headline).toFixed(1)}x faster (worst pairing of any two runs ${worst.toFixed(1)}x), 0 behaviour differences`,
		);
	} else console.log("\nNO WINNER: every contender differs from the baseline");
	rmSync(out, { recursive: true });
	process.exitCode = winner ? 0 : 1;
}
