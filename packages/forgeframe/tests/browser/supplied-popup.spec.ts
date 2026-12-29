import { createServer } from "node:http";
import { expect, type Page, test } from "@playwright/test";
import type { ComponentInstance } from "../../src/types";
import { buildLibrary } from "./library-build";
import { closeServers, listen } from "./servers";

/**
 * A popup that the page opens on the click and passes to `render()` after
 * asynchronous work.
 */

declare const window: Window &
	typeof globalThis & {
		popup: Window | null;
		instance: ComponentInstance<{ order: string }>;
		pay: (mode: "query" | "body") => void;
		outcome: string | undefined;
		received: string[];
		finishOrder: () => void;
	};

let consumerOrigin: string;
let hostOrigin: string;

test.beforeAll(async () => {
	const library = await buildLibrary();
	consumerOrigin = await listen(
		createServer((req, res) => {
			const script = library.get(req.url ?? "/");
			res.setHeader("Content-Type", script ? "text/javascript" : "text/html");
			if (req.url === "/coop")
				res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
			res.end(
				script ?? '<!doctype html><button>Pay</button><div id="mount"></div>',
			);
		}),
	);
	hostOrigin = await listen(
		createServer((req, res) => {
			const script = library.get(req.url ?? "/");
			res.setHeader("Content-Type", script ? "text/javascript" : "text/html");
			res.end(
				script ??
					`<!doctype html><title>host ${req.method}</title><script type="module">
			import {initHost, prop} from "/library.js";
			const host = initHost({props:{order:prop.string(), onPaid:prop.function({args:[prop.string()]})}, consumerOrigins:"*"});
			const props = await host.ready;
			await props.onPaid(props.order);
			</script>`,
			);
		}),
	);
});

test.afterAll(closeServers);

/** Clicks Pay, which opens a blank popup, and leaves the order unfinished. */
async function clickPay(
	page: Page,
	{ path = "/", method = "GET" }: { path?: string; method?: "GET" | "POST" },
): Promise<Page> {
	await page.goto(`${consumerOrigin}${path}`);
	await page.evaluate(
		async ({ url, method }) => {
			const libraryUrl = "/library.js";
			const { create, prop } = await import(libraryUrl);
			const Component = create({
				tag: "browser-supplied-popup",
				url,
				context: "popup",
				initTimeout: 5000,
				props: {
					order: {
						schema: prop.string(),
						...(method === "POST" ? { bodyParam: true } : {}),
					},
					onPaid: prop.function({ args: [prop.string()] }),
				},
			});
			window.received = [];
			const order = new Promise<string>((resolve) => {
				window.finishOrder = () => resolve("order-7");
			});
			document.querySelector("button")?.addEventListener("click", async () => {
				window.popup = window.open("", "", "width=420,height=360");
				if (window.popup)
					window.popup.document.body.textContent = "Creating your order";
				window.instance = Component({
					order: await order,
					onPaid: (id: string) => void window.received.push(id),
				});
				window.outcome = await window.instance
					.render("#mount", "popup", { window: window.popup })
					.then(
						() => "rendered",
						(error: Error & { code?: string }) => error.code ?? error.message,
					);
			});
		},
		{ url: `${hostOrigin}/host`, method },
	);
	const opened = page.waitForEvent("popup");
	await page.click("button");
	return opened;
}

const outcome = (page: Page) => page.evaluate(() => window.outcome);

for (const method of ["GET", "POST"] as const) {
	test(`renders into a popup opened before the order existed, by ${method}`, async ({
		page,
	}) => {
		const popup = await clickPay(page, { method });
		await expect(popup.locator("body")).toHaveText("Creating your order");
		await page.evaluate(() => window.finishOrder());

		await expect.poll(() => outcome(page)).toBe("rendered");
		await expect
			.poll(() => page.evaluate(() => window.received))
			.toEqual(["order-7"]);
		expect(await popup.title()).toBe(`host ${method}`);
		expect(page.context().pages()).toHaveLength(2);

		await page.evaluate(() => window.instance.close());
		await expect.poll(() => popup.isClosed()).toBe(true);
	});
}

test("a popup closed while the order is created rejects with CLOSED", async ({
	page,
}) => {
	const popup = await clickPay(page, {});
	await popup.close();
	await page.evaluate(() => window.finishOrder());
	await expect.poll(() => outcome(page)).toBe("CLOSED");
	expect(page.context().pages()).toHaveLength(1);
});

test("a popup that already shows another page is refused and stays open", async ({
	page,
}) => {
	const popup = await clickPay(page, {});
	// The page navigates it: WebKit would cut off a popup that the user navigates.
	await page.evaluate((url) => {
		if (window.popup) window.popup.location.href = url;
	}, `${hostOrigin}/elsewhere`);
	await popup.waitForURL(`${hostOrigin}/elsewhere`);
	await page.evaluate(() => window.finishOrder());
	await expect.poll(() => outcome(page)).toBe("VALIDATION");
	expect(popup.isClosed()).toBe(false);
});

test("a second render of the same popup is refused and leaves the first working", async ({
	page,
}) => {
	const popup = await clickPay(page, {});
	const refused = page.evaluate(async (url) => {
		const libraryUrl = "/library.js";
		const { create } = await import(libraryUrl);
		const other = create({ tag: "browser-supplied-other", url })();
		window.finishOrder();
		// The click handler starts its render first, in the same task.
		await Promise.resolve();
		await Promise.resolve();
		const code = await other
			.render("#mount", "popup", { window: window.popup })
			.then(
				() => "rendered",
				(error: Error & { code?: string }) => error.code ?? error.message,
			);
		await other.close();
		return code;
	}, `${hostOrigin}/host`);
	expect(await refused).toBe("VALIDATION");
	await expect.poll(() => outcome(page)).toBe("rendered");
	expect(popup.isClosed()).toBe(false);
});

test("Cross-Origin-Opener-Policy disconnects the popup only in WebKit", async ({
	page,
	browserName,
}) => {
	await clickPay(page, { path: "/coop" });
	await page.evaluate(() => window.finishOrder());
	// WebKit reports a popup that left its blank page as closed.
	await expect
		.poll(() => outcome(page))
		.toBe(browserName === "webkit" ? "CLOSED" : "rendered");
});
