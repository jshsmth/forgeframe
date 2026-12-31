/**
 * Proves a rewrite of the natural size measurement against a baseline, in real
 * browsers.
 *
 *   node packages/forgeframe/bench/content-size/run.mjs check base=git:a7b4301 new=.
 *
 *   … run.mjs mutants base=git:a7b4301 new=.    plants bugs to test the suite
 *   … run.mjs bench base=git:a7b4301 new=.      times every workload
 *
 * Each `label=location` is a version: a checkout, a `.ts` file, or `git:<ref>`.
 * The first is the baseline.
 *
 * Environment: ENGINES=chromium,firefox,webkit  SEEDS=300  FROM=0  TABS=4  VERBOSE=1
 *   Each seed gives a wild page, a plain one and one of nested boxes, beside those
 *   written by hand.
 *   PAGE="seed 12;plain 3;own width" runs only these pages
 */
import process from "node:process";
import { ENGINES, openHarness, startServer } from "./browsers.mjs";
import { checkEngine, summarize } from "./check.mjs";
import { MEMORY_MUTANTS, MUTANTS, PROOF_ALONE, plant } from "./mutants.mjs";
import { NONE, readSource, toExpression } from "./versions.mjs";
import { WORKLOADS } from "./workloads.mjs";

const { env } = process;
const [command, ...locations] = process.argv.slice(2);
const engines = (env.ENGINES ?? "chromium,firefox,webkit").split(",");
const sources = Object.fromEntries(
	locations.map((argument) => {
		const [name, location] = argument.split(/=(.*)/s);
		return [name, readSource(location)];
	}),
);

/**
 * The code of each version, with the references: the baseline twice, because
 * browsers vary on their own, and the page that nobody measures. The baseline
 * runs a third time as `again`, which has to pass like any other version.
 */
function toVersions({ base, ...others }) {
	const code = toExpression(base);
	return {
		none: NONE,
		base: code,
		control: code,
		again: code,
		...Object.fromEntries(
			Object.entries(others).flatMap(([name, source]) => [
				[name, toExpression(source)],
				...(source.includes(PROOF_ALONE[0])
					? [[PROOF, toExpression(plant(source, PROOF_ALONE))]]
					: []),
			]),
		),
	};
}

/**
 * The version that trusts the proof from the styles alone. It has to pass every
 * page that does not need the test.
 */
const PROOF = "proof";

async function check() {
	const versions = toVersions(sources);
	await Promise.all(
		engines.map(async (engine) => {
			const results = await checkEngine(engine, versions, {
				seeds: Number(env.SEEDS ?? 300),
				from: Number(env.FROM ?? 0),
				...(env.PAGE && { only: env.PAGE.split(";") }),
				tabs: Number(env.TABS ?? 4),
			});
			for (const name of Object.keys(versions).slice(3))
				report(engine, name, results);
		}),
	);
}

function report(engine, name, all) {
	const wanted = all.filter(({ page }) => name !== PROOF || !page.needsTest);
	const results = wanted.filter(({ page }) => !page.isKnown);
	// Pages that a version without the full test cannot get right, see `isKnown`.
	for (const { page, versions } of wanted)
		if (page.isKnown && versions[name].different.length > 0)
			console.log(
				`${engine.padEnd(9)} ${name.padEnd(9)} KNOWN DIFFERENCE on "${page.name}": ${versions[name].different[0]}`,
			);
	const { pages, failed, calmer, once } = summarize(results, name);
	const crashed = results.filter(({ crash }) => crash);
	const rate = ((100 * failed.length) / pages).toFixed(1);
	console.log(
		`${engine.padEnd(9)} ${name.padEnd(9)} ${pages} pages, ${failed.length} different (${rate}%), ${calmer.length} calmer, ${once.length} not repeated${crashed.length ? `, ${crashed.length} CRASHED ${crashed[0].page.name} ${crashed[0].crash}` : ""}`,
	);
	if (failed.length + crashed.length > 0) process.exitCode = 1;
	for (const { page, versions } of env.VERBOSE ? failed : failed.slice(0, 8))
		console.log(
			`    ${page.name}\n      ${versions[name].different.slice(0, env.VERBOSE ? 9 : 3).join("\n      ")}`,
		);
	for (const { page, versions } of once)
		console.log(`    not repeated: ${page.name}: ${versions[name].once[0]}`);
	if (env.CALMER)
		for (const { page, versions } of calmer.slice(0, 8))
			console.log(
				`    calmer: ${page.name}\n      ${versions[name].calmer.slice(0, 4).join("\n      ")}`,
			);
}

/**
 * Plants mistakes in a version, one at a time, and shows which pages notice them. A
 * mistake counts as noticed when the same thing differs on a page in every one of
 * three more runs, and the version itself passes that page each time. A single
 * repeat is not enough: with many versions on a page, a browser can be so late that
 * a short transition differs for no reason, and any mistake would seem noticed.
 */
async function mutants() {
	const label = Object.keys(sources)[1];
	const wanted = (mutants) =>
		Object.entries(mutants).filter(
			([name]) => !env.ONLY || name.includes(env.ONLY),
		);
	const proof = plant(sources[label], PROOF_ALONE);
	const groups = [
		[proof, wanted(MUTANTS)],
		[sources[label], wanted(MEMORY_MUTANTS)],
	];
	const all = groups.flatMap(([, mutants]) => mutants);
	const base = toExpression(sources.base);
	const noticed = new Map();
	const options = {
		seeds: Number(env.SEEDS ?? 40),
		from: Number(env.FROM ?? 0),
		tabs: Number(env.TABS ?? 4),
	};
	// An error may come from how the mistake was planted, so it proves nothing.
	const differencesIn = ({ versions, crash }, name) =>
		crash || versions.unbroken.different.length > 0
			? []
			: versions[name].different.filter((line) => !line.includes("threw"));
	const differs = (result, name) => differencesIn(result, name).length > 0;
	const run = async (engine, source, group) => {
		const versions = {
			none: NONE,
			base,
			control: base,
			unbroken: toExpression(source),
			...Object.fromEntries(
				group.map(([name, change]) => [
					name,
					toExpression(plant(source, change)),
				]),
			),
		};
		const first = await checkEngine(engine, versions, {
			...options,
			stop: () => false,
		});
		const only = group.flatMap(([name]) =>
			first
				.filter((result) => differs(result, name))
				.slice(0, 6)
				.map(({ page }) => page.name),
		);
		const repeats = [];
		for (let time = 0; time < 3; time++)
			repeats.push(
				await checkEngine(engine, versions, {
					...options,
					only: [...new Set(only)],
				}),
			);
		/** What differs in every repeat, by the part before its values. */
		const proofOf = (name, page) => {
			const lines = repeats.map((results) => {
				const result = results.find((one) => one.page.name === page);
				return result ? differencesIn(result, name) : [];
			});
			return lines[0].find((line) =>
				lines.every((others) =>
					others.some((other) => other.split(":")[0] === line.split(":")[0]),
				),
			);
		};
		for (const [name] of group) {
			const count = first.filter((result) => differs(result, name)).length;
			const page = only.find((page) => proofOf(name, page));
			if (page)
				noticed.set(
					name,
					`${engine}, ${count} pages, such as ${page}: ${proofOf(name, page)}`,
				);
		}
	};
	// One engine that notices a mistake is enough, so the next gets what is left.
	for (const engine of engines)
		for (const [source, mutants] of groups) {
			const left = mutants.filter(([name]) => !noticed.has(name));
			for (let from = 0; from < left.length; from += 14)
				await run(engine, source, left.slice(from, from + 14));
		}
	for (const [name] of all)
		console.log(
			noticed.has(name)
				? `caught   ${name}\n           ${noticed.get(name).slice(0, 170)}`
				: `SURVIVED ${name}`,
		);
	const survivors = all.length - noticed.size;
	console.log(
		`${label}: ${all.length - survivors} of ${all.length} planted bugs caught`,
	);
	if (survivors > 0) process.exitCode = 1;
}

/** Layouts, style updates and allocated bytes of one measurement, in Chromium. */
async function countWork(tab, names) {
	const session = await tab.context().newCDPSession(tab);
	await session.send("Performance.enable");
	const read = async () => {
		const { metrics } = await session.send("Performance.getMetrics");
		return Object.fromEntries(metrics.map(({ name, value }) => [name, value]));
	};
	const work = {};
	for (const name of names) {
		await tab.evaluate((name) => void measureOnce(name), name);
		await session.send("HeapProfiler.collectGarbage");
		const before = await read();
		await tab.evaluate((name) => void measureOnce(name), name);
		const after = await read();
		work[name] = {
			layouts: after.LayoutCount - before.LayoutCount,
			kilobytes: Math.round(
				(after.JSHeapUsedSize - before.JSHeapUsedSize) / 1024,
			),
		};
	}
	return work;
}

/** Times every workload, one engine after the other, with nothing beside it. */
async function bench() {
	const versions = Object.fromEntries(
		Object.entries(sources).map(([name, source]) => [
			name,
			toExpression(source),
		]),
	);
	const names = Object.keys(versions);
	const others = names.slice(1);
	const cell = (value) => value.toFixed(value < 10 ? 2 : 1);
	for (const engine of engines) {
		const server = await startServer();
		const browser = await ENGINES[engine].launch();
		const gains = Object.fromEntries(others.map((name) => [name, []]));
		console.log(
			`\n${engine} ${browser.version()}: median ms of one measurement, and how many times as fast as the baseline\n`,
		);
		const isChromium = engine === "chromium";
		console.log(
			`| workload | base | floor | ${others.join(" | ")} |${isChromium ? " layouts | kB |" : ""}`,
		);
		console.log(`|${"---|".repeat(others.length + (isChromium ? 5 : 3))}`);
		for (const workload of WORKLOADS) {
			if (env.ONLY && !workload.name.includes(env.ONLY)) continue;
			const tab = await openHarness(browser, server.url);
			await tab.evaluate(
				([versions, workload]) => startTiming(versions, workload),
				[versions, workload],
			);
			const times = await tab.evaluate(
				([names, budget]) => timeAll(names, budget),
				[[...names, "floor"], Number(env.BUDGET ?? 700)],
			);
			const work = isChromium ? await countWork(tab, names) : undefined;
			const columns = others.map((name) => {
				const gain = times.base / times[name];
				gains[name].push(gain);
				return `${cell(times[name])} (${gain.toFixed(gain < 10 ? 2 : 0)}x)`;
			});
			const counts = work
				? ` ${names.map((name) => work[name].layouts).join(" / ")} | ${names.map((name) => work[name].kilobytes).join(" / ")} |`
				: "";
			console.log(
				`| ${workload.target}, ${workload.name} | ${cell(times.base)} | ${cell(times.floor)} | ${columns.join(" | ")} |${counts}`,
			);
			await tab.context().close();
		}
		for (const [name, all] of Object.entries(gains))
			console.log(
				`${engine} ${name}: ${Math.exp(all.reduce((sum, gain) => sum + Math.log(gain), 0) / all.length).toFixed(2)}x geometric mean, slowest ${Math.min(...all).toFixed(2)}x`,
			);
		await browser.close();
		server.close();
	}
}

const commands = { check, bench, mutants };
await commands[command]();
