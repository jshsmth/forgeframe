import { defineConfig } from "@playwright/test";

const ci = Boolean(process.env.CI);

/**
 * Chromium's tests mostly wait and Firefox's mostly compute, so side by side
 * they keep the machine busy, and one after the other they do not. Each gets
 * two of the workers, and WebKit takes what is free. A run of chosen engines
 * has no limit, so one engine alone gets every worker.
 */
const besideOthers = process.argv.some((arg) => arg.startsWith("--project"))
	? {}
	: { workers: 2 };

export default defineConfig({
	testDir: "tests/browser",
	globalSetup: "./tests/browser/global-setup.ts",
	// Every worker launches its own headless browser, so windows never compete
	// for focus. A headed run shares one desktop: add `--workers=1` to it.
	fullyParallel: true,
	workers: 4,
	// A stray test.only must not silently skip the rest of the suite in CI.
	forbidOnly: ci,
	// A retry tells a flake from a hard failure; a test that passes only on
	// retry still fails the run.
	retries: ci ? 1 : 0,
	failOnFlakyTests: ci,
	globalTimeout: ci ? 30 * 60_000 : 0,
	reporter: ci
		? [["github"], ["html", { open: "never" }], ["list"]]
		: [["list"]],
	use: {
		// A failed test always keeps its DOM snapshots, actions, network, console
		// and sources. The film strip on top is a screencast of every passing test
		// too, which costs a tenth of a local run. To see one, set `CI=1`.
		trace: { mode: "retain-on-failure", screenshots: ci },
		screenshot: "only-on-failure",
		// A video records every passing test as well, so only a retry has one. The
		// trace of a first failure in CI already holds its film strip.
		video: ci ? "on-first-retry" : "off",
	},
	projects: [
		{ name: "chromium", ...besideOthers, use: { browserName: "chromium" } },
		{ name: "firefox", ...besideOthers, use: { browserName: "firefox" } },
		{ name: "webkit", use: { browserName: "webkit" } },
	],
});
