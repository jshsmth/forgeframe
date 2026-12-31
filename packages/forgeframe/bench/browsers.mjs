/**
 * Measures the codec's workloads in Chromium, Firefox and WebKit, for
 * `run-wire.mjs --browsers`.
 */
import { readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { chromium, firefox, webkit } from "@playwright/test";
import { bundleAll, labels, median, out } from "./compare.mjs";

const ROUNDS = 3;
const [base, ...contenders] = labels;

/** Serves the builds under `/build/` and this directory under `/bench/`. */
async function serve() {
	const server = createServer((req, res) => {
		const [, root, path] = /^\/(build|bench)\/([\w/.-]+)$/.exec(req.url) ?? [];
		// Isolated pages get a finer clock.
		res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
		res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
		res.setHeader("Content-Type", path ? "text/javascript" : "text/html");
		res.end(
			path
				? readFileSync(join(root === "build" ? out : import.meta.dirname, path))
				: "<!doctype html>",
		);
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	return server;
}

/** Runs in the page: milliseconds for one operation of each workload. */
async function measureInPage(label) {
	const SAMPLES = 15;
	// A browser rounds its clock, by up to 1 ms, so each sample repeats the
	// operation for long enough that the rounding does not matter.
	const SAMPLE_MS = 30;
	const { openWorkloads } = await import("/bench/wire-workloads.mjs");
	const work = await openWorkloads(await import(`/build/${label}/lib.mjs`));
	const time = (operation, count) => {
		const start = performance.now();
		for (let i = 0; i < count; i++) operation();
		return performance.now() - start;
	};
	const result = {};
	for (const [name, [operation]] of Object.entries(work)) {
		let count = 1;
		while (time(operation, count) < SAMPLE_MS) count *= 2;
		time(operation, count);
		const samples = Array.from(
			{ length: SAMPLES },
			() => time(operation, count) / count,
		).sort((a, b) => a - b);
		result[name] = samples[SAMPLES >> 1];
		// Let the browser collect garbage and paint between workloads.
		await new Promise((resolve) => setTimeout(resolve));
	}
	return result;
}

/** Measures one version in a browser of its own. */
async function measure(engine, origin, label) {
	const browser = await engine.launch();
	try {
		const page = await browser.newPage();
		await page.goto(origin);
		return await page.evaluate(measureInPage, label);
	} finally {
		await browser.close();
	}
}

/**
 * Prints the latency of every version that the command line names, by browser.
 *
 * @param {{ exports: Record<string, string> }} suite What each source module exports
 */
export async function compareInBrowsers({ exports }) {
	await bundleAll(exports);
	const server = await serve();
	const origin = `http://127.0.0.1:${server.address().port}`;
	for (const engine of [chromium, firefox, webkit]) {
		// One browser at a time, taking turns, so that no version gets a quieter machine.
		const runs = Object.fromEntries(labels.map((label) => [label, []]));
		for (let round = 0; round < ROUNDS; round++)
			for (const label of labels)
				runs[label].push(await measure(engine, origin, label));

		const workloads = Object.keys(runs[base][0]);
		const p50 = (label, workload) =>
			median(runs[label].map((run) => run[workload]));
		const speedup = (label, workload) =>
			p50(base, workload) / p50(label, workload);
		/** The slowest run of a version against the fastest of the baseline. */
		const worst = (label, workload) =>
			Math.min(...runs[base].map((run) => run[workload])) /
			Math.max(...runs[label].map((run) => run[workload]));
		console.log(
			`\n${engine.name().toUpperCase()} p50 in ms (median of ${ROUNDS} interleaved browsers; worst pairing of any two)`,
		);
		console.log(
			`  ${"workload".padEnd(30)}${`${base} ms`.padStart(9)}${contenders.map((label) => `${`${label} ms`.padStart(10)}  faster   worst`).join("")}`,
		);
		for (const workload of workloads)
			console.log(
				`  ${workload.padEnd(30)}${p50(base, workload).toFixed(2).padStart(9)}${contenders
					.map(
						(label) =>
							p50(label, workload).toFixed(2).padStart(10) +
							`${speedup(label, workload).toFixed(1)}x`.padStart(8) +
							`${worst(label, workload).toFixed(1)}x`.padStart(8),
					)
					.join("")}`,
			);
	}
	server.close();
	rmSync(out, { recursive: true });
}
