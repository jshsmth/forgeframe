import { createServer } from "node:http";
import { expect, type Page, test } from "@playwright/test";
import type { ComponentInstance } from "../../src/types";
import { hostFrame } from "./host-frame";
import { buildLibrary } from "./library-build";
import { closeServers, listen } from "./servers";

/**
 * What the consumer page does without calling `close()`: it navigates away
 * while a popup is open, or removes the rendered iframe.
 */

interface CleanupGlobals {
	instance: ComponentInstance<Record<string, unknown>>;
	instances: () => number;
	events: string[];
	rendering: Promise<string>;
}

declare const window: Window & typeof globalThis & CleanupGlobals;

let consumerOrigin: string;
let hostOrigin: string;

test.beforeAll(async () => {
	const library = await buildLibrary();
	const serve = (routes: (url: string) => string) =>
		listen(
			createServer((req, res) => {
				const script = library.get(req.url ?? "/");
				res.setHeader("Content-Type", script ? "text/javascript" : "text/html");
				res.end(script ?? routes(req.url ?? "/"));
			}),
		);
	consumerOrigin = await serve(
		() => '<!doctype html><div id="mount"></div><div id="other"></div>',
	);
	hostOrigin = await serve((url) =>
		url === "/silent"
			? "<!doctype html>"
			: `<!doctype html><script type="module">
		import {initHost} from "/library.js";
		await initHost({props:{}, consumerOrigins:"*"}).ready;
		</script>`,
	);
});

test.afterAll(closeServers);

/** Starts a render and records its lifecycle events, also in `sessionStorage`. */
async function startRender(
	page: Page,
	context: "iframe" | "popup",
	path = "/",
): Promise<void> {
	await page.goto(consumerOrigin);
	await page.evaluate(
		async ({ url, context }) => {
			const libraryUrl = "/library.js";
			const { create } = await import(libraryUrl);
			const Component = create({
				tag: "browser-page-cleanup",
				url,
				initTimeout: 20_000,
				props: {},
			});
			window.instance = Component();
			window.instances = () => Component.instances.length;
			window.events = [];
			for (const name of ["close", "closed", "error"] as const)
				window.instance.event.on(name, () => {
					window.events.push(name);
					sessionStorage.setItem("events", window.events.join(" "));
				});
			window.rendering = window.instance.render("#mount", context).then(
				() => "rendered",
				(error: Error & { code?: string }) => `${error.code}`,
			);
		},
		{ url: `${hostOrigin}${path}`, context },
	);
}

const rendering = (page: Page) => page.evaluate(() => window.rendering);

test("a popup closes when the consumer page navigates away", async ({
	page,
}) => {
	const popupOpened = page.waitForEvent("popup");
	await startRender(page, "popup");
	const popup = await popupOpened;
	expect(await rendering(page)).toBe("rendered");

	await page.goto(`${consumerOrigin}/next`);

	await expect.poll(() => popup.isClosed()).toBe(true);
	expect(await page.evaluate(() => sessionStorage.getItem("events"))).toMatch(
		/^close\b/,
	);
});

test("a popup closes when the consumer tab closes", async ({ page }) => {
	const popupOpened = page.waitForEvent("popup");
	await startRender(page, "popup");
	const popup = await popupOpened;
	expect(await rendering(page)).toBe("rendered");
	await page.close();
	await expect.poll(() => popup.isClosed()).toBe(true);
});

test("a popup still loading closes when the consumer page reloads", async ({
	page,
}) => {
	const popupOpened = page.waitForEvent("popup");
	await startRender(page, "popup", "/silent");
	const popup = await popupOpened;
	await page.reload();
	await expect.poll(() => popup.isClosed()).toBe(true);
});

test("a page restored with the Back button does not show a live popup instance", async ({
	page,
}) => {
	const popupOpened = page.waitForEvent("popup");
	await startRender(page, "popup");
	const popup = await popupOpened;
	expect(await rendering(page)).toBe("rendered");
	await page.goto(`${consumerOrigin}/next`);
	await expect.poll(() => popup.isClosed()).toBe(true);

	await page.goBack();
	// A reloaded page has no instance; a restored one has a closed one.
	expect(await page.evaluate(() => window.instances?.() ?? 0)).toBe(0);
});

test("removing the iframe closes its instance", async ({ page }) => {
	await startRender(page, "iframe");
	expect(await rendering(page)).toBe("rendered");
	await page.evaluate(() => document.querySelector("#mount")?.remove());

	await expect
		.poll(() => page.evaluate(() => window.events))
		.toEqual(["close", "closed"]);
	expect(await page.evaluate(() => window.instances())).toBe(0);
});

test("removing the iframe while it loads cancels the render", async ({
	page,
}) => {
	await startRender(page, "iframe", "/silent");
	await hostFrame(page, hostOrigin);
	await page.evaluate(() => document.querySelector("#mount")?.remove());
	expect(await rendering(page)).toBe("CANCELLED");
	expect(await page.evaluate(() => window.instances())).toBe(0);
});

test("moving the iframe, also through a short removal, keeps the instance", async ({
	page,
}) => {
	await startRender(page, "iframe");
	expect(await rendering(page)).toBe("rendered");
	await page.evaluate(async () => {
		const other = document.querySelector("#other");
		const content = document.querySelector("#mount")?.firstElementChild;
		if (!other || !content) throw new Error("Missing content");
		for (let move = 0; move < 4; move++) {
			content.remove();
			await new Promise((resolve) => setTimeout(resolve, 500));
			other.append(content);
			await new Promise((resolve) => setTimeout(resolve, 300));
		}
	});
	await new Promise((resolve) => setTimeout(resolve, 2500));
	expect(await page.evaluate(() => window.events)).toEqual([]);
	expect(await page.evaluate(() => window.instances())).toBe(1);
});
