/**
 * Compares what customers download from several versions, bundled by the same
 * tools: Vite's build of a page, then gzip and brotli.
 *
 *   node packages/forgeframe/scripts/measure-bundles.mjs \
 *     3.0.0=npm:forgeframe@3.0.0 main=git:main new=packages/forgeframe zoid=npm:zoid@11.0.1
 *
 * Each argument is a label and `npm:<package>@<version>`, `git:<ref>`, or a
 * package directory. The last two are built here, so an old `dist` is not
 * measured by accident. Add `--modules` for the bytes of each source module in
 * each bundle; a published ForgeFrame has no source maps, so name its git
 * commit instead.
 */
import { execFileSync } from "node:child_process";
import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
} from "node:fs";
import { SourceMap } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import {
	bundlePage,
	compressedSizes,
	customerPages,
} from "./customer-bundles.mjs";

const repoRoot = resolve(import.meta.dirname, "../../..");
const work = mkdtempSync(join(tmpdir(), "measure-bundles-"));
const showModules = process.argv.includes("--modules");
const versions = process.argv
	.slice(2)
	.filter((argument) => !argument.startsWith("--"))
	.map((argument) => argument.split(/=(.*)/s));

/** The directory of an installed or built package. */
function packageDirectory(label, location) {
	const directory = join(work, label);
	mkdirSync(directory);
	const run = (command, args, cwd, input) =>
		execFileSync(command, args, { cwd, input, maxBuffer: 1e9, stdio: "pipe" });
	if (location.startsWith("npm:")) {
		run("npm", ["init", "--yes"], directory);
		run(
			"npm",
			["install", "--ignore-scripts", "--legacy-peer-deps", location.slice(4)],
			directory,
		);
		return join(directory, "node_modules", location.slice(4).split("@")[0]);
	}
	let source = resolve(location);
	if (location.startsWith("git:")) {
		const archive = run("git", ["archive", location.slice(4)], repoRoot);
		run("tar", ["-x"], directory, archive);
		symlinkSync(
			join(repoRoot, "node_modules"),
			join(directory, "node_modules"),
		);
		source = join(directory, "packages/forgeframe");
	}
	const vite = join(repoRoot, "node_modules/vite/bin/vite.js");
	const built = join(directory, "built");
	const outDir = ["--outDir", join(built, "dist"), "--emptyOutDir", "false"];
	const classic = ["--config", "vite.config.global.ts"];
	run("node", [vite, "build", ...outDir, "--sourcemap", "hidden"], source);
	run("node", [vite, "build", ...outDir, ...classic], source);
	copyFileSync(join(source, "package.json"), join(built, "package.json"));
	return built;
}

/** A module's path in its package: `src/errors.ts`, `zoid/dist/src/child.js`. */
const moduleName = (source) =>
	source === undefined || source.includes("customer-page")
		? "bundler"
		: source.replace(
				/^(?:.*node_modules|.*packages\/forgeframe|(?:\.\.\/)*\.\.)\//,
				"",
			);

/** The raw bytes of each module, and what the compressed bundle loses without it. */
async function moduleSizes({ code, map }) {
	const segments = [];
	const lineStarts = [0];
	for (let at = code.indexOf("\n"); at !== -1; at = code.indexOf("\n", at + 1))
		lineStarts.push(at + 1);
	const traced = new SourceMap(map);
	let previous;
	for (let line = 0; line < lineStarts.length; line++) {
		const end = lineStarts[line + 1] ?? code.length;
		for (let at = lineStarts[line]; at < end; at++) {
			const { originalSource } = traced.findEntry(line, at - lineStarts[line]);
			const name = moduleName(originalSource);
			if (name !== previous) segments.push({ name, text: "" });
			segments.at(-1).text += code[at];
			previous = name;
		}
	}
	const whole = await compressedSizes(code);
	const names = [...new Set(segments.map(({ name }) => name))];
	const sizes = await Promise.all(
		names.map(async (name) => {
			const own = segments.filter((segment) => segment.name === name);
			const others = segments.filter((segment) => segment.name !== name);
			const text = (parts) => parts.map((segment) => segment.text).join("");
			const rest = await compressedSizes(text(others));
			return {
				module: name,
				raw: Buffer.byteLength(text(own)),
				gzip: whole.gzip - rest.gzip,
				brotli: whole.brotli - rest.brotli,
			};
		}),
	);
	return sizes.sort((a, b) => b.gzip - a.gzip);
}

try {
	const table = {};
	const modules = [];
	for (const [label, location] of versions) {
		const directory = packageDirectory(label, location);
		const { name, module } = JSON.parse(
			readFileSync(join(directory, "package.json"), "utf8"),
		);
		const isForgeFrame = name === "forgeframe";
		const files = {
			[name]: resolve(directory, module),
			"forgeframe/react": join(directory, "dist/react.js"),
		};
		// zoid exports other names, so only the whole of it is comparable.
		const pages = isForgeFrame
			? customerPages
			: { "everything from forgeframe": `export * from "${name}";` };
		for (const [page, code] of Object.entries(pages)) {
			const bundle = await bundlePage(code, files);
			table[page] ??= {};
			table[page][label] = await compressedSizes(bundle.code);
			if (showModules)
				modules.push([`${label}: ${page}`, await moduleSizes(bundle)]);
		}
		const script = readdirSync(join(directory, "dist")).find((file) =>
			["forgeframe.global.js", "zoid.min.js"].includes(file),
		);
		table["the classic script, as published"] ??= {};
		table["the classic script, as published"][label] = await compressedSizes(
			readFileSync(join(directory, "dist", script)),
		);
	}
	for (const format of ["gzip", "brotli", "raw"]) {
		console.log(`\n${format}, in bytes`);
		console.table(
			Object.fromEntries(
				Object.entries(table).map(([page, sizes]) => [
					page,
					Object.fromEntries(
						Object.entries(sizes).map(([label, size]) => [label, size[format]]),
					),
				]),
			),
		);
	}
	for (const [title, sizes] of modules) {
		console.log(`\n${title}, by module`);
		console.table(sizes);
	}
} finally {
	rmSync(work, { recursive: true, force: true });
}
