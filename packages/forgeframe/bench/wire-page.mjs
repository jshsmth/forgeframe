// Runs the comparison where there is a document: in a page, or in jsdom.
import { edgeCases, openRealm, randomCase } from "./wire-cases.mjs";
import { createChecker } from "./wire-checks.mjs";
import { domCases } from "./wire-dom-cases.mjs";

/**
 * @param {Window} otherSite - A window of another origin
 * @param {{every: number, seeds: number}} share - Which general cases to run
 */
export async function compareInPage(base, next, otherSite, { every, seeds }) {
	await openRealm();
	const { stats, failures, check, checkMessage } = createChecker(base, next);
	for (const wireCase of domCases(otherSite)) await check(wireCase, "edge");
	const domCount = stats.edge;
	let index = 0;
	for (const wireCase of edgeCases())
		if (index++ % every === 0) await check(wireCase, "edge");
	for (let seed = 0; seed < seeds; seed++) {
		await check(randomCase(seed), "random");
		checkMessage(seed, "random");
	}
	return { stats, domCount, failures: failures.slice(0, 20) };
}
