import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { build, InlineConfig, Plugin } from "vite";

/**
 * The bundles the browser suite serves. In an ordinary run `global-setup.ts`
 * builds each one once and saves it for every worker. A spec builds its own
 * when none was saved. Vite loads only where a build runs, so a worker that
 * reads a saved bundle never pays for it.
 */

type BuildResult = Awaited<ReturnType<typeof build>>;

/** Set by `global-setup.ts` when it saved this run's bundles: their folder. */
export const BUNDLES_VARIABLE = "FORGEFRAME_BROWSER_BUNDLES";

const pathTo = (relative: string) =>
	fileURLToPath(new URL(relative, import.meta.url));

/** The files of a single-output, non-watch build. */
export function buildOutput(result: BuildResult) {
	const built = Array.isArray(result) ? result[0] : result;
	if (built === undefined || !("output" in built))
		throw new Error("Unexpected watch build");
	return built.output;
}

/** The code of a build's first JavaScript chunk. */
export function entryCode(result: BuildResult): string {
	const chunk = buildOutput(result).find((entry) => entry.type === "chunk");
	if (!chunk) throw new Error("Missing JavaScript bundle");
	return chunk.code;
}

async function runBuild(config: InlineConfig): Promise<BuildResult> {
	const vite = await import("vite");
	return vite.build({
		logLevel: "silent",
		...config,
		build: { ...config.build, write: false },
	});
}

async function compileLibrary(): Promise<Record<string, string>> {
	const files: Record<string, string> = {};
	const result = await runBuild({ configFile: pathTo("../../vite.config.ts") });
	for (const entry of buildOutput(result)) {
		if (entry.type !== "chunk") continue;
		const path =
			entry.fileName === "forgeframe.js" ? "library.js" : entry.fileName;
		files[`/${path}`] = entry.code;
	}
	if (!files["/library.js"] || !files["/react.js"])
		throw new Error("Missing library entry chunks");
	return files;
}

const compileGlobalScript = async (): Promise<string> =>
	entryCode(
		await runBuild({ configFile: pathTo("../../vite.config.global.ts") }),
	);

/** A fixture module and its packages as one file. */
const compileFixture = async (
	entry: string,
	mode: "development" | "production",
	plugins: Plugin[] = [],
): Promise<string> =>
	entryCode(
		await runBuild({
			configFile: false,
			plugins,
			define: { "process.env.NODE_ENV": JSON.stringify(mode) },
			build: {
				lib: { entry: pathTo(entry), formats: ["es"], fileName: "fixture" },
			},
		}),
	);

/**
 * Resolves `forgeframe` and `forgeframe/react` to the production build's
 * entries, and their relative imports to its shared chunks.
 */
function productionLibrary(files: Record<string, string>): Plugin {
	const prefix = "\0forgeframe-build:";
	const entries: Record<string, string> = {
		forgeframe: "/library.js",
		"forgeframe/react": "/react.js",
	};
	return {
		name: "forgeframe-production-library",
		resolveId(source, importer) {
			const entry = entries[source];
			if (entry) return prefix + entry;
			if (importer?.startsWith(prefix) && source.startsWith("./"))
				return `${prefix}/${source.slice(2)}`;
			return null;
		},
		load(id) {
			return id.startsWith(prefix) ? files[id.slice(prefix.length)] : null;
		},
	};
}

/** Every bundle, by the name of the file that holds it as JSON. */
const compilers = {
	library: compileLibrary,
	"global-script": compileGlobalScript,
	// Development React on purpose: only that build replays effects.
	"react-journey": async () =>
		compileFixture("./react-journey-fixture.ts", "development", [
			productionLibrary(await compileLibrary()),
		]),
	"late-props-react": () =>
		compileFixture("./late-props-react.ts", "production"),
} satisfies Record<string, () => Promise<unknown>>;

type Bundles = {
	[Name in keyof typeof compilers]: Awaited<
		ReturnType<(typeof compilers)[Name]>
	>;
};

/**
 * Builds every bundle; `save` receives each one as JSON. It leaves out a
 * bundle that does not build, so only the specs that need it fail, with the
 * error of their own build.
 */
export async function compileBundles(
	save: (file: string, json: string) => Promise<void>,
): Promise<void> {
	await Promise.allSettled(
		Object.entries(compilers).map(async ([name, compile]) =>
			save(`${name}.json`, JSON.stringify(await compile())),
		),
	);
}

async function readBundle<Name extends keyof Bundles>(
	name: Name,
): Promise<Bundles[Name]> {
	const directory = process.env[BUNDLES_VARIABLE];
	const saved =
		directory &&
		(await readFile(join(directory, `${name}.json`), "utf8").catch(() => ""));
	if (saved) return JSON.parse(saved);
	const compile: () => Promise<unknown> = compilers[name];
	return (await compile()) as Bundles[Name];
}

/**
 * The production library build, keyed by the path each file is
 * served at: `/library.js` (the root `forgeframe` entry), `/react.js` (the
 * `forgeframe/react` entry) and every shared chunk at its own file name, which
 * is where the entries' relative imports resolve.
 */
export const buildLibrary = async (): Promise<ReadonlyMap<string, string>> =>
	new Map(Object.entries(await readBundle("library")));

/** The classic script build: the file that sets `window.ForgeFrame`. */
export const buildGlobalScript = (): Promise<string> =>
	readBundle("global-script");

/** The consumer page of `react-journey.spec.ts`, with the production library. */
export const buildReactJourney = (): Promise<string> =>
	readBundle("react-journey");

/** The React exports that the host page of `late-props.spec.ts` uses. */
export const buildLatePropsReact = (): Promise<string> =>
	readBundle("late-props-react");
