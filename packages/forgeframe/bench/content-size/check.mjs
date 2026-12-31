import process from "node:process";
import { ENGINES, openHarness, startServer } from "./browsers.mjs";
import { HIDDEN_PAGES, hiddenPage } from "./hidden-pages.mjs";
import { NESTED_PAGES, nestedPage } from "./nested-pages.mjs";
import { boxPage, EDGE_PAGES, randomPage } from "./pages.mjs";
import { QUERY_PAGES, queryPage } from "./query-pages.mjs";
import { changingPage, oddPage, REVIEW_PAGES } from "./review-pages.mjs";

const HANDWRITTEN = [
	...EDGE_PAGES,
	...REVIEW_PAGES,
	...QUERY_PAGES,
	...NESTED_PAGES,
	...HIDDEN_PAGES,
];

/** How many pages one tab runs at the same time. */
const AT_ONCE = Number(process.env.AT_ONCE ?? 4);
/** Screens to test on; the second has the pixels of a page zoomed to 125%. */
const SCALES = [1, 1.25];
/** How often a page that differs runs again on each screen. */
const REPEATS = 10;
/** After this many, a difference that never came back is given up. */
const FIRST_REPEATS = 3;
/** How likely chance may be when a difference counts. */
const CHANCE = 0.001;

/** A version in a random place, because the first to start gets the calmest page. */
const shuffle = (versions) =>
	Object.fromEntries(
		Object.entries(versions)
			.map((entry) => ({ entry, place: Math.random() }))
			.sort((a, b) => a.place - b.place)
			.map(({ entry }) => entry),
	);

/** How likely it is that all of `more` and `less` out of `runs` each come from one rate. */
export function chanceOf(more, less, runs) {
	const choose = (from, count) => {
		let ways = 1;
		for (let i = 0; i < count; i++) ways *= (from - i) / (i + 1);
		return ways;
	};
	const total = more + less;
	let sum = 0;
	for (let count = more; count <= Math.min(runs, total); count++)
		sum += choose(runs, count) * choose(runs, total - count);
	return sum / choose(2 * runs, total);
}

/**
 * Runs a page again and leaves the differences that a version has more often than one
 * more copy of the baseline. Browsers, most of all WebKit, lay out some pages in one
 * of two ways each time, so that a difference can come back without any reason.
 */
async function repeat(browser, url, versions, page, result) {
	const names = Object.keys(result.versions).filter(
		(name) => result.versions[name].different.length > 0,
	);
	const { none, base, control } = versions;
	const suspects = { none, base, control, repeated: base };
	for (const name of names) suspects[name] = versions[name];
	const keysOf = (lines) => lines.map((line) => line.split(":")[0]);
	const confirmed = Object.fromEntries(names.map((name) => [name, new Set()]));
	for (const deviceScaleFactor of SCALES) {
		const counts = Object.fromEntries(
			["repeated", ...names].map((name) => [name, new Map()]),
		);
		const countOf = (name, key) => counts[name].get(key) ?? 0;
		for (let run = 1; run <= REPEATS; run++) {
			const tab = await openHarness(browser, url, { deviceScaleFactor });
			const [again] = await tab.evaluate(
				([versions, page]) => globalThis.runPages(versions, [page], 1),
				[shuffle(suspects), page],
			);
			await tab.context().close();
			for (const [name, count] of Object.entries(counts))
				for (const key of keysOf(again.versions[name].different))
					count.set(key, (count.get(key) ?? 0) + 1);
			const hasComeBack = names.some((name) => counts[name].size > 0);
			if (run === FIRST_REPEATS && !hasComeBack) break;
		}
		for (const name of names)
			for (const [key, more] of counts[name])
				if (chanceOf(more, countOf("repeated", key), REPEATS) < CHANCE)
					confirmed[name].add(key);
	}
	for (const name of names) {
		const version = result.versions[name];
		const isConfirmed = (line) => confirmed[name].has(line.split(":")[0]);
		version.once = version.different.filter((line) => !isConfirmed(line));
		version.different = version.different.filter(isConfirmed);
	}
}

/**
 * Runs all pages in one engine. `versions` maps a name to its code and needs a
 * `base` and a `none`. Returns the results by page.
 */
export async function checkEngine(
	engine,
	versions,
	{ seeds, from = 0, tabs = 4, edges = HANDWRITTEN, only, stop } = {},
) {
	const server = await startServer();
	const browser = await ENGINES[engine].launch({
		// Playwright hides them, but they take room from the content.
		ignoreDefaultArgs: ["--hide-scrollbars"],
	});
	const pages = only
		? only.map((name) => {
				const [, kind, seed] =
					/^(seed|plain|box|changing|odd|query|nested|hidden) (\d+)$/.exec(
						name,
					) ?? [];
				if (kind === "box") return boxPage(Number(seed));
				if (kind === "changing") return changingPage(Number(seed));
				if (kind === "odd") return oddPage(Number(seed));
				if (kind === "query") return queryPage(Number(seed));
				if (kind === "nested") return nestedPage(Number(seed));
				if (kind === "hidden") return hiddenPage(Number(seed));
				return kind
					? randomPage(Number(seed), kind === "plain")
					: edges.find((page) => page.name === name);
			})
		: [
				...edges,
				...Array.from({ length: seeds }, (_, index) => [
					randomPage(from + index),
					randomPage(from + index, true),
					boxPage(from + index),
					changingPage(from + index),
					oddPage(from + index),
					queryPage(from + index),
					nestedPage(from + index),
					hiddenPage(from + index),
				]).flat(),
			];
	const results = [];
	const batches = [];
	for (let from = 0; from < pages.length; from += 24)
		batches.push(pages.slice(from, from + 24));
	const work = async (_, tabIndex) => {
		let index = 0;
		for (let batch = batches.shift(); batch; batch = batches.shift()) {
			// A new tab for each batch, so that no page inherits another's state.
			const deviceScaleFactor = SCALES[(tabIndex + index++) % SCALES.length];
			const tab = await openHarness(browser, server.url, { deviceScaleFactor });
			results.push(
				...(await tab.evaluate(
					([versions, batch, width]) =>
						globalThis.runPages(versions, batch, width),
					[versions, batch, AT_ONCE],
				)),
			);
			await tab.context().close();
			if (stop?.(results)) break;
		}
	};
	try {
		await Promise.all(Array.from({ length: tabs }, work));
		if (!stop) {
			const suspects = results.filter(({ versions }) =>
				Object.values(versions).some(({ different }) => different.length > 0),
			);
			const next = async () => {
				for (let one = suspects.shift(); one; one = suspects.shift())
					await repeat(browser, server.url, versions, one.page, one);
			};
			await Promise.all(Array.from({ length: tabs }, next));
		}
	} finally {
		await browser.close();
		server.close();
	}
	return results;
}

/** Counts and examples for each version, from the results of one engine. */
export function summarize(results, name) {
	const failed = results.filter(
		({ versions }) => versions[name].different.length > 0,
	);
	const calmer = results.filter(
		({ versions }) => versions[name].calmer.length > 0,
	);
	const once = results.filter(
		({ versions }) => versions[name].once?.length > 0,
	);
	return { pages: results.length, failed, calmer, once };
}
