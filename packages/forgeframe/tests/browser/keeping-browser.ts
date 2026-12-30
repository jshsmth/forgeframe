import { spawn } from "node:child_process";
import { firefox, webkit } from "@playwright/test";
import { startChromium } from "./chromium-process";

/**
 * Browsers that keep a page for the Back button. Playwright turns this off in
 * every engine, so each one starts in its own way, and the pages have to report
 * what happens themselves: Playwright loses track of a restored page.
 */

/** Opens a URL and returns a function that closes the browser. */
type OpenBrowser = (url: string) => Promise<() => Promise<void>>;

const openChromium: OpenBrowser = async (url) => {
	const browser = await startChromium();
	await browser.openUnattached(url);
	return () => browser.close();
};

const openFirefox: OpenBrowser = async (url) => {
	const browser = await firefox.launch({
		firefoxUserPrefs: {
			"fission.bfcacheInParent": true,
			"browser.sessionhistory.max_total_viewers": 8,
		},
	});
	const page = await browser.newPage();
	await page.goto(url);
	return () => browser.close();
};

/** Starts WebKit without the inspector connection that turns its page cache off. */
const openWebKit: OpenBrowser = async (url) => {
	// A process group, because the launcher is a script around the browser.
	const browser = spawn(webkit.executablePath(), ["--headless", url], {
		detached: true,
		stdio: "ignore",
	});
	const exited = new Promise((resolve) => browser.once("close", resolve));
	return async () => {
		if (browser.pid) process.kill(-browser.pid, "SIGKILL");
		await exited;
	};
};

export const openKeepingBrowser: Record<string, OpenBrowser> = {
	chromium: openChromium,
	firefox: openFirefox,
	webkit: openWebKit,
};
