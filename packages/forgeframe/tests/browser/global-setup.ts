import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUNDLES_VARIABLE, compileBundles } from "./library-build";

/** Builds the suite's bundles once, before any worker starts. */
export default async function globalSetup(): Promise<() => Promise<void>> {
	const directory = await mkdtemp(join(tmpdir(), "forgeframe-browser-"));
	const remove = () => rm(directory, { recursive: true, force: true });
	try {
		await compileBundles((file, json) =>
			writeFile(join(directory, file), json),
		);
	} catch (error) {
		await remove();
		throw error;
	}
	// Workers inherit the environment.
	process.env[BUNDLES_VARIABLE] = directory;
	return remove;
}
