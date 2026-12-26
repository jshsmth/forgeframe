import { copyFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";
import { defineConfig } from "vite";
import { TEST_SCENARIO_IDS } from "./consumer/test-lab/scenario-ids.ts";
import {
	certificatePlugins,
	sourceAlias,
	versionDefine,
} from "./vite.shared.ts";

const shouldOpenBrowser = process.env.FORGEFRAME_PLAYGROUND_OPEN !== "0";
const consumerOutDir = resolve(import.meta.dirname, "dist/consumer");

function staticConsumerRoutes(): Plugin {
	let outDir = consumerOutDir;
	let write = true;
	return {
		name: "forgeframe-static-consumer-routes",
		apply: "build",
		configResolved(config) {
			outDir = resolve(config.root, config.build.outDir);
			write = config.build.write;
		},
		closeBundle() {
			if (!write) return;
			const source = resolve(outDir, "index.html");
			const routeDirectories = [
				resolve(outDir, "company"),
				resolve(outDir, "tests"),
				...TEST_SCENARIO_IDS.map((scenarioId) =>
					resolve(outDir, "tests", scenarioId),
				),
			];

			for (const routeDirectory of routeDirectories) {
				mkdirSync(routeDirectory, { recursive: true });
				copyFileSync(source, resolve(routeDirectory, "index.html"));
			}
		},
	};
}

export default defineConfig(({ command }) => ({
	plugins: [...certificatePlugins(command), staticConsumerRoutes()],
	root: resolve(import.meta.dirname, "consumer"),
	cacheDir: resolve(import.meta.dirname, "node_modules/.vite-consumer"),
	define: versionDefine,
	resolve: { alias: sourceAlias },
	server: {
		port: 5173,
		strictPort: true,
		open: shouldOpenBrowser,
	},
	build: {
		outDir: consumerOutDir,
		emptyOutDir: true,
		rolldownOptions: {
			input: {
				main: resolve(import.meta.dirname, "consumer/index.html"),
				redirect: resolve(import.meta.dirname, "consumer/redirect.html"),
			},
		},
	},
}));
