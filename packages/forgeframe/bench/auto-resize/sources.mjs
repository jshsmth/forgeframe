import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

export const FILE = "auto-resize.ts";
const PATH = "src/core/host";
const root = resolve(import.meta.dirname, "../../../..");

/**
 * Reads a source file of one version.
 *
 * @param location - A package directory, a file, or `git:<ref>`
 */
export function readSource(location, file = FILE) {
	if (location.startsWith("git:"))
		return execFileSync(
			"git",
			["show", `${location.slice(4)}:packages/forgeframe/${PATH}/${file}`],
			{ cwd: root, encoding: "utf8" },
		);
	const path = resolve(location);
	return readFileSync(
		statSync(path).isFile() ? path : join(path, PATH, file),
		"utf8",
	);
}
