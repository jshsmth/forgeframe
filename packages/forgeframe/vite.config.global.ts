import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";
import { shortenInternalNames } from "./internal-names.ts";
import library from "./vite.config.ts";

const { version } = JSON.parse(
	readFileSync(resolve(import.meta.dirname, "package.json"), "utf8"),
) as { version: string };

/**
 * The root entry as one classic script that sets `window.ForgeFrame`, for
 * pages without a build step. Runs after the ESM build, whose output it keeps.
 */
export default defineConfig({
	define: library.define ?? {},
	plugins: [shortenInternalNames()],
	build: {
		lib: {
			entry: resolve(import.meta.dirname, "src/global.ts"),
			formats: ["iife"],
			name: "ForgeFrame",
			fileName: () => "forgeframe.global.js",
		},
		rolldownOptions: {
			// A repeated string compresses better than the name of a constant.
			optimization: { inlineConst: true },
			// People copy this file to their own servers, away from LICENSE.
			output: {
				// Minifiers write a `const` where it is used, but not a `var`.
				topLevelVar: false,
				postBanner: `/*! ForgeFrame v${version} | MIT License | https://github.com/jshsmth/forgeframe */`,
			},
		},
		emptyOutDir: false,
		sourcemap: false,
		minify: "oxc",
		target: "es2022",
	},
});
