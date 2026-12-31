import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { shortenInternalNames } from "./internal-names.ts";

const packageJson = JSON.parse(
	readFileSync(resolve(import.meta.dirname, "package.json"), "utf8"),
) as { version: string };

/**
 * Leaves `prop` as a namespace import of `prop.js`, from which a customer's
 * bundler takes only the builders that a page uses. Bundled here, the namespace
 * would become an object, which keeps every member.
 */
function importPropBuilders(): Plugin {
	return {
		name: "import-prop-builders",
		enforce: "pre",
		resolveId: (id) =>
			id === "./builders" ? { id: "./prop.js", external: true } : null,
	};
}

export default defineConfig({
	define: {
		__FORGEFRAME_VERSION__: JSON.stringify(packageJson.version),
	},
	plugins: [importPropBuilders(), shortenInternalNames()],
	build: {
		// One build for every entry, so modules they share are emitted once and
		// exist once per page.
		lib: {
			entry: {
				forgeframe: resolve(import.meta.dirname, "src/index.ts"),
				react: resolve(import.meta.dirname, "src/react.ts"),
				// Not in the package's exports: only `forgeframe.js` imports it.
				prop: resolve(import.meta.dirname, "src/props/prop/builders.ts"),
			},
			formats: ["es"],
			fileName: (_format, entryName) => `${entryName}.js`,
		},
		rolldownOptions: {
			external: ["react"],
			// A repeated string compresses better than the name of a constant.
			optimization: { inlineConst: true },
			output: {
				chunkFileNames: "shared-[hash].js",
				// Minifiers write a `const` where it is used, but not a `var`.
				topLevelVar: false,
			},
		},
		sourcemap: false,
		minify: "oxc",
		target: "es2022",
	},
});
