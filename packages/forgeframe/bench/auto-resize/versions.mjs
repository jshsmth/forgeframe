import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";
import { GLOBALS } from "./browser.mjs";
import { FILE, readSource } from "./sources.mjs";

/**
 * Builds a version into a function that takes the globals of a browser and
 * returns its `watchContentSize`.
 *
 * @param source - The text of `auto-resize.ts`
 * @param contentSize - The text of the `content-size.ts` that it imports
 */
export async function compile(source, contentSize) {
	const directory = mkdtempSync(join(tmpdir(), "auto-resize-"));
	try {
		writeFileSync(join(directory, FILE), source);
		writeFileSync(join(directory, "content-size.ts"), contentSize);
		const [{ output }] = await build({
			configFile: false,
			logLevel: "error",
			root: directory,
			build: {
				write: false,
				minify: false,
				target: "es2022",
				lib: {
					entry: join(directory, FILE),
					formats: ["iife"],
					name: "version",
				},
			},
		});
		const evaluate = new Function(
			...GLOBALS,
			// A module is strict: without this, a misspelled variable becomes a global.
			`"use strict";\n${output[0].code}\nreturn version.watchContentSize;`,
		);
		return (globals) => evaluate(...GLOBALS.map((name) => globals[name]));
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}

export const load = (location) =>
	compile(readSource(location), readSource(location, "content-size.ts"));
