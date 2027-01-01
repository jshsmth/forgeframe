import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUNDLES_VARIABLE, compileBundles } from "./library-build";

/**
 * Whether this process is one ordinary `playwright test` run. Watch mode, UI
 * mode and editors run the setup once and then many runs, with edits between
 * them. A bundle saved for those would hide the edits.
 */
const isSingleRun = () =>
	process.argv[2] === "test" &&
	!process.argv.some((arg) => arg.startsWith("--ui")) &&
	!process.env.PWTEST_WATCH;

/** Builds the suite's bundles once for a single run, before any worker starts. */
export default async function globalSetup(): Promise<
	(() => Promise<void>) | undefined
> {
	if (!isSingleRun()) return undefined;
	const directory = await mkdtemp(join(tmpdir(), "forgeframe-browser-"));
	await compileBundles((file, json) => writeFile(join(directory, file), json));
	// Workers inherit the environment.
	process.env[BUNDLES_VARIABLE] = directory;
	return () => rm(directory, { recursive: true, force: true });
}
