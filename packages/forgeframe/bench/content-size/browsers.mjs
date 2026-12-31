import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { chromium, firefox, webkit } from "@playwright/test";

export const ENGINES = { chromium, firefox, webkit };

/** An empty page that is isolated, which makes the browser's clock precise. */
export async function startServer() {
	const server = createServer((_request, response) => {
		response.setHeader("Content-Type", "text/html");
		response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
		response.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
		response.end("<!doctype html><body style='margin:0'>");
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	return {
		url: `http://127.0.0.1:${server.address().port}/`,
		close: () => {
			server.closeAllConnections();
			server.close();
		},
	};
}

const scripts = ["harness.js", "timing.js"].map((name) =>
	readFileSync(new URL(name, import.meta.url), "utf8"),
);

export async function openHarness(browser, url, options = {}, tries = 3) {
	const context = await browser.newContext({
		viewport: { width: 1000, height: 700 },
		...options,
	});
	const page = await context.newPage();
	try {
		await page.goto(url, { timeout: 20_000 });
	} catch (error) {
		// WebKit rarely never gets an answer. A new tab does.
		await context.close();
		if (tries === 0) throw error;
		return openHarness(browser, url, options, tries - 1);
	}
	for (const content of scripts) await page.addScriptTag({ content });
	return page;
}
