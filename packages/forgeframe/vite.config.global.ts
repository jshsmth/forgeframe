import { resolve } from "node:path";
import { defineConfig } from "vite";
import library from "./vite.config";

/**
 * The root entry as one classic script that sets `window.ForgeFrame`, for
 * pages without a build step. Runs after the ESM build, whose output it keeps.
 */
export default defineConfig({
	define: library.define ?? {},
	build: {
		lib: {
			entry: resolve(import.meta.dirname, "src/index.ts"),
			formats: ["iife"],
			name: "ForgeFrame",
			fileName: () => "forgeframe.global.js",
		},
		emptyOutDir: false,
		sourcemap: false,
		minify: "oxc",
		target: "es2022",
	},
});
