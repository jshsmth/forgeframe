import { defineConfig } from "@playwright/test";

const ci = Boolean(process.env.CI);

export default defineConfig({
	testDir: "tests/browser",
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
		trace: "retain-on-failure",
		screenshot: "only-on-failure",
		// Recording every passing test slows the CI run, so CI records only the
		// retry. The trace of a first failure already holds its screenshots.
		video: ci ? "on-first-retry" : "retain-on-failure",
	},
	projects: [
		{ name: "chromium", use: { browserName: "chromium" } },
		{ name: "firefox", use: { browserName: "firefox" } },
		{ name: "webkit", use: { browserName: "webkit" } },
	],
});
