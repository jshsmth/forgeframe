/**
 * Looks for code that a version does not need: it leaves out one condition,
 * operand or statement at a time, and lists what no scenario misses.
 *
 *   node packages/forgeframe/bench/auto-resize/ablate.mjs git:a7b4301
 *
 * What is listed is either not needed, or a gap in the scenarios.
 */
import process from "node:process";
import { isMainThread } from "node:worker_threads";
import { parseSync } from "vite";
import { cases } from "./cases.mjs";
import { compare } from "./compare.mjs";
import { runAll, serve } from "./pool.mjs";
import { play } from "./scenarios.mjs";
import { FILE, readSource } from "./sources.mjs";
import { compile } from "./versions.mjs";

/** Every edit that leaves out one piece of the source. */
export function listAblations(source) {
	const edits = [];
	const lineOf = (index) => source.slice(0, index).split("\n").length;
	const text = ({ start, end }) => source.slice(start, end);
	const edit = (node, replacement, what) =>
		edits.push({
			start: node.start,
			end: node.end,
			replacement,
			name: `${lineOf(node.start)}: ${what} ${text(node).replace(/\s+/g, " ").slice(0, 90)}`,
		});
	const visit = (node) => {
		if (!node || typeof node !== "object") return;
		if (Array.isArray(node)) return node.forEach(visit);
		if (node.type?.startsWith("TS") && node.type !== "TSAsExpression") return;
		if (node.type === "LogicalExpression") {
			edit(node, `(${text(node.left)})`, "only the left of");
			edit(node, `(${text(node.right)})`, "only the right of");
		}
		if (node.type === "ConditionalExpression") {
			edit(node, `(${text(node.consequent)})`, "always");
			edit(node, `(${text(node.alternate)})`, "never");
		}
		if (node.type === "IfStatement") {
			edit(node.test, "true", "if true instead of");
			edit(node.test, "false", "if false instead of");
		}
		if (node.type === "ExpressionStatement") edit(node, ";", "without");
		if (node.type === "SpreadElement") edit(node, "", "without");
		for (const child of Object.values(node)) visit(child);
	};
	visit(parseSync(FILE, source).program.body);
	return edits;
}

const BASELINE = "git:a7b4301";
let baseline;
serve(async ({ location, edit, seeds }) => {
	const contentSize = readSource(location, "content-size.ts");
	const source = readSource(location);
	baseline ??= await compile(
		readSource(BASELINE),
		readSource(BASELINE, "content-size.ts"),
	);
	let install;
	try {
		install = await compile(
			source.slice(0, edit.start) + edit.replacement + source.slice(edit.end),
			contentSize,
		);
	} catch {
		return { edit, killed: "does not compile" };
	}
	for (const scenario of cases(seeds)) {
		let difference;
		try {
			difference = compare(
				scenario,
				play(scenario, baseline),
				install,
				location === BASELINE,
			);
		} catch (error) {
			difference = error.message;
		}
		if (difference) return { edit, killed: scenario.seed ?? scenario.name };
	}
	return { edit };
});

if (isMainThread) {
	const [location, seeds = "4000"] = process.argv.slice(2);
	// The first one changes nothing. It must survive, or the others prove nothing.
	const control = { start: 0, end: 0, replacement: "", name: "nothing" };
	const edits = [control, ...listAblations(readSource(location))];
	const results = await runAll(
		import.meta.filename,
		edits.map((edit) => ({ location, edit, seeds: Number(seeds) })),
	);
	const [{ killed }, ...rest] = results;
	if (killed !== undefined)
		throw new Error(`The version itself differs: ${killed}`);
	const kept = rest.filter((result) => result.killed === undefined);
	console.log(`${rest.length} pieces, ${kept.length} that no scenario misses:`);
	for (const { edit } of kept) console.log(`  ${edit.name}`);
}
