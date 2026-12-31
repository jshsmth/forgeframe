import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import {
	bundlePage,
	compressedSizes,
	customerPages,
} from "./customer-bundles.mjs";

/**
 * Size budgets for each published ESM entry and the classic script, counted together with the
 * chunks it statically imports, in bytes and about 2% above the size. "raw" is the bytes as
 * published; the ESM build shortens identifiers but keeps whitespace, so only
 * the classic script is fully minified.
 * Raise a budget only in the change that needs the extra bytes, and say why
 * in its description.
 */
const budgets = {
	"forgeframe.js": { raw: 138_200, gzip: 39_800 },
	"react.js": { raw: 8_350, gzip: 3_120 },
	"forgeframe.global.js": { raw: 111_000, gzip: 35_800 },
};

/**
 * Budgets for what a page downloads that imports a part of ForgeFrame, after
 * its own build. They catch code that reaches the wrong page, which the
 * budgets above cannot see.
 */
const pageBudgets = {
	"initHost only (widget page)": { gzip: 19_000 },
	"create and prop (embedding page)": { gzip: 29_100 },
	// Fails when a bundler can no longer leave out the unused builders.
	"create and three prop types": { gzip: 26_800 },
};

const distDir =
	process.argv[2] ?? fileURLToPath(new URL("../dist", import.meta.url));

/**
 * An entry's file and every chunk it statically imports, each once. Matches
 * minified forms such as `import{a}from"./x.js"` and `export*from"./x.js"`.
 */
function staticGraph(file, seen = new Set()) {
	if (seen.has(file)) return seen;
	seen.add(file);
	const code = readFileSync(file, "utf8");
	for (const [, specifier] of code.matchAll(
		/(?:^|[;\s}])(?:import|export)\s*(?:[^"'`;]*?[\s}*]from\s*)?["'](\.{1,2}\/[^"']+)["']/g,
	)) {
		staticGraph(resolve(dirname(file), specifier), seen);
	}
	return seen;
}

const kilobytes = (bytes) => `${(bytes / 1000).toFixed(1)} kB`;
let failed = false;

function checkBudget(name, sizes, budget, label = name) {
	const measured = Object.keys(budget).map(
		(kind) =>
			`${kind} ${kilobytes(sizes[kind])} (budget ${kilobytes(budget[kind])})`,
	);
	console.log(`${label}: ${measured.join(", ")}`);
	const over = Object.keys(budget).filter((kind) => sizes[kind] > budget[kind]);
	if (over.length > 0) {
		console.error(`${name} exceeds its ${over.join(" and ")} budget`);
		failed = true;
	}
}

for (const [entry, budget] of Object.entries(budgets)) {
	const files = [...staticGraph(resolve(distDir, entry))];
	const bundle = Buffer.concat(files.map((file) => readFileSync(file)));
	const sizes = {
		raw: bundle.length,
		gzip: gzipSync(bundle, { level: 9 }).length,
	};
	const chunks = files.length - 1;
	checkBudget(
		entry,
		sizes,
		budget,
		`${entry} (+${chunks} shared chunk${chunks === 1 ? "" : "s"})`,
	);
}
for (const [page, budget] of Object.entries(pageBudgets)) {
	const { code } = await bundlePage(customerPages[page], {
		forgeframe: resolve(distDir, "forgeframe.js"),
	});
	checkBudget(page, await compressedSizes(code), budget);
}
if (failed) process.exit(1);
