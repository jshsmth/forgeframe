import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { resolve } from "node:path";

const FILE = "packages/forgeframe/src/core/host/content-size.ts";
const repository = resolve(import.meta.dirname, "../../../..");

/** The source of `git:<ref>`, of a checkout, or of a file. */
export function readSource(location) {
	if (location.startsWith("git:"))
		return execFileSync("git", ["show", `${location.slice(4)}:${FILE}`], {
			cwd: repository,
			encoding: "utf8",
		});
	return readFileSync(
		location.endsWith(".ts") ? location : resolve(location, FILE),
		"utf8",
	);
}

/** An expression that evaluates to the module's exports. */
export function toExpression(source) {
	const code = stripTypeScriptTypes(source).replace(/^export /gm, "");
	return `(() => {${code}\nreturn { createPageKeeper, measureNaturalSize, toFrameWidth, measureScrollBars };})()`;
}

/** Never measures: shows the page as nobody had touched it. */
export const NONE = `({
	createPageKeeper: () => ({}),
	measureNaturalSize: () => ({ width: 0, height: 0 }),
})`;
