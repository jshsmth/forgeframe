import { resolve } from "node:path";
import { defineConfig } from "vitest/config";
import viteConfig from "./vite.config.ts";

export default defineConfig({
	define: viteConfig.define ?? {},
	resolve: {
		// Exact matches, so the bare `forgeframe` alias cannot capture `forgeframe/react`.
		alias: [
			{ find: /^@\//, replacement: `${resolve(import.meta.dirname, "src")}/` },
			{
				find: /^forgeframe$/,
				replacement: resolve(import.meta.dirname, "src/index.ts"),
			},
			{
				find: /^forgeframe\/react$/,
				replacement: resolve(import.meta.dirname, "src/react.ts"),
			},
		],
	},
	test: {
		environment: "./tests/jsdom-environment.ts",
		include: ["tests/**/*.test.ts"],
		// Reuse workers, so jsdom loads once per worker instead of once per file.
		// The setup file gives each file a new window and fresh source modules.
		isolate: false,
		setupFiles: ["tests/setup.ts"],
		restoreMocks: true,
		clearMocks: true,
		// Stubbed globals and env vars never leak into the next test.
		unstubGlobals: true,
		unstubEnvs: true,
		coverage: {
			include: ["src/**/*.ts"],
			// Just under the current totals, so a real drop fails the run.
			thresholds: {
				statements: 99,
				branches: 96.5,
				functions: 99,
				lines: 99,
				// Security-critical checks stay fully covered.
				"src/core/host/consumer-origin-policy.ts": { 100: true },
				"src/render/iframe-configuration.ts": { 100: true },
				"src/window/name-payload.ts": { 100: true },
				"src/{communication/messenger,core/host/security,utils/origin-pattern}.ts":
					{
						statements: 100,
						functions: 100,
						lines: 100,
					},
			},
		},
	},
});
