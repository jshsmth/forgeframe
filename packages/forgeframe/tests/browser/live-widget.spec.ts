import { createServer } from "node:http";
import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import type { ComponentInstance, Host } from "../../src/types";
import { hostFrame } from "./host-frame";
import { buildLibrary } from "./library-build";
import { closeServers, listen } from "./servers";

/**
 * Running widgets where only a real browser can tell: origins that are not a
 * secure context, a widget inside a widget, controls and errors after the
 * render, the size a popup opens at, and many instances at once.
 */

type Library = typeof import("../../src/index");

interface WidgetProps extends Record<string, unknown> {
	label: string;
	onPick: (choice: string) => string | Promise<string>;
}

interface WidgetExports {
	readLabel: () => string | Promise<string>;
	fail: () => void;
}

type Widget = ComponentInstance<WidgetProps, WidgetProps, WidgetExports>;

/** What the consumer and host pages keep between `evaluate` calls. */
interface WidgetGlobals {
	library: Library;
	widget: Widget;
	picks: string[];
	errors: string[];
	host: Host<WidgetProps>;
	props: { label: string; onPick: (choice: string) => Promise<string> };
	inner: Widget;
}

declare const window: Window & typeof globalThis & WidgetGlobals;

/** Loopback addresses count as secure, so these two are served by routing. */
const PLAIN_CONSUMER = "http://shop.example.test";
const PLAIN_HOST = "http://widget.example.test";

const CONSUMER_PAGE = '<!doctype html><div id="mount"></div>';

const hostPage = (body = "") => `<!doctype html><button>Pick</button>
	<div id="inner" style="width:200px;height:100px"></div>
	<script type="module">
	import {create,initHost,prop} from "/library.js";
	const props = {label:prop.string(), onPick:prop.function({args:[prop.string()],returns:prop.string()})};
	const host = initHost({props, consumerOrigins:"*"});
	window.host = host;
	window.props = await host.ready;
	${body}
	await host.export({
		readLabel: () => window.props.label,
		fail: () => { throw new Error("The widget failed"); },
	});
	</script>`;

let library: ReadonlyMap<string, string>;
let consumerOrigin: string;
let hostOrigin: string;
let innerOrigin: string;

test.beforeAll(async () => {
	library = await buildLibrary();
	const serve = (html: string) =>
		listen(
			createServer((req, res) => {
				const script = library.get(req.url ?? "/");
				res.setHeader("Content-Type", script ? "text/javascript" : "text/html");
				res.end(script ?? html);
			}),
		);
	consumerOrigin = await serve(CONSUMER_PAGE);
	innerOrigin = await serve(hostPage());
	// This host is a consumer too: it passes its label on to a third origin.
	hostOrigin = await serve(
		hostPage(`if (location.pathname === "/outer") {
			window.inner = create({
				tag: "browser-live-widget-inner",
				url: "${innerOrigin}/",
				props,
			})({
				label: window.props.label + " inside",
				onPick: (choice) => window.props.onPick("inner " + choice),
			});
			host.onProps((next) => {
				void window.inner.updateProps({label: next.label + " inside"});
			});
			await window.inner.render("#inner");
		}`),
	);
});

test.afterAll(closeServers);

/** Opens the consumer page and renders one widget in it. */
async function renderWidget(
	page: Page,
	options: {
		consumer?: string;
		url?: string;
		context?: "iframe" | "popup";
		dimensions?: { width: number; height: number };
	} = {},
): Promise<void> {
	await page.goto(options.consumer ?? consumerOrigin);
	await page.evaluate(
		async ({ url, context, dimensions }) => {
			const libraryUrl = "/library.js";
			const { create, prop }: Library = await import(libraryUrl);
			window.picks = [];
			window.errors = [];
			window.widget = create({
				tag: "browser-live-widget",
				url,
				dimensions,
				props: {
					label: prop.string(),
					onPick: prop.function({
						args: [prop.string()],
						returns: prop.string(),
					}),
				},
				exports: prop.object({
					readLabel: prop.function({ args: [], returns: prop.string() }),
					fail: prop.function({ args: [] }),
				}),
			})({
				label: "first",
				onPick: (choice) => {
					window.picks.push(choice);
					return `${choice} accepted`;
				},
			});
			window.widget.event.on("error", (error) => {
				window.errors.push(error.message);
			});
			await window.widget.render("#mount", context);
		},
		{
			url: options.url ?? `${hostOrigin}/`,
			context: options.context ?? "iframe",
			dimensions: options.dimensions ?? { width: 320, height: 240 },
		},
	);
	await page.waitForFunction(() => window.widget.exports !== undefined);
}

/** Answers both plain HTTP origins, which have no server behind them. */
function routePlainOrigins(context: BrowserContext): Promise<unknown> {
	return context.route(/^http:\/\/(shop|widget)\.example\.test\//, (route) => {
		const url = new URL(route.request().url());
		const script = library.get(url.pathname);
		return route.fulfill({
			contentType: script ? "text/javascript" : "text/html",
			body:
				script ?? (url.origin === PLAIN_CONSUMER ? CONSUMER_PAGE : hostPage()),
		});
	});
}

for (const context of ["iframe", "popup"] as const) {
	test(`${context} works between plain HTTP sites, where secure-context APIs are missing`, async ({
		page,
	}) => {
		await routePlainOrigins(page.context());
		const popup = context === "popup" ? page.waitForEvent("popup") : null;
		await renderWidget(page, {
			consumer: PLAIN_CONSUMER,
			url: `${PLAIN_HOST}/`,
			context,
		});
		const host = popup ? await popup : await hostFrame(page, PLAIN_HOST);
		// Without this the test would prove nothing that loopback does not.
		expect(await page.evaluate(() => isSecureContext)).toBe(false);
		expect(await host.evaluate(() => isSecureContext)).toBe(false);

		await page.evaluate(() => window.widget.updateProps({ label: "second" }));
		expect(await host.evaluate(() => window.props.label)).toBe("second");
		expect(await host.evaluate(() => window.props.onPick("card"))).toBe(
			"card accepted",
		);
		await page.evaluate(() => window.widget.close());
		if (popup)
			await expect.poll(async () => (await popup).isClosed()).toBe(true);
		else await expect(page.locator("iframe")).toHaveCount(0);
	});
}

test("a widget renders another widget inside itself, across three origins", async ({
	page,
}) => {
	await renderWidget(page, { url: `${hostOrigin}/outer` });
	const outer = await hostFrame(page, hostOrigin);
	const inner = await hostFrame(page, innerOrigin);
	expect(await inner.evaluate(() => window.props.label)).toBe("first inside");

	// An update travels down both levels, and a call travels back up.
	await page.evaluate(() => window.widget.updateProps({ label: "second" }));
	await expect
		.poll(() => inner.evaluate(() => window.props.label))
		.toBe("second inside");
	expect(await inner.evaluate(() => window.props.onPick("card"))).toBe(
		"inner card accepted",
	);
	expect(await page.evaluate(() => window.picks)).toEqual(["inner card"]);

	// Closing the inner widget leaves the outer one's own session working.
	await outer.evaluate(() => window.inner.close());
	await expect(
		page.locator("#mount iframe").contentFrame().locator("iframe"),
	).toHaveCount(0);
	expect(await outer.evaluate(() => window.props.onPick("cash"))).toBe(
		"cash accepted",
	);
});

test("a running widget hides, shows and takes focus", async ({ page }) => {
	await renderWidget(page);
	const iframe = page.locator("#mount iframe");
	const host = await hostFrame(page, hostOrigin);
	await expect(iframe).toBeVisible();

	await host.evaluate(() => window.host.hide());
	await expect(iframe).toBeHidden();
	await host.evaluate(() => window.host.show());
	await expect(iframe).toBeVisible();

	// The consumer moves focus first: a host's own window.focus() can be enough,
	// which would hide a consumer that never focuses its iframe.
	await expect(iframe).not.toBeFocused();
	await page.evaluate(() => window.widget.focus());
	await expect(iframe).toBeFocused();
	await iframe.evaluate((element) => element.blur());
	await expect(iframe).not.toBeFocused();
	await host.evaluate(() => window.host.focus());
	await expect(iframe).toBeFocused();
	expect(await host.evaluate(() => document.hasFocus())).toBe(true);
});

test("host errors reach the consumer without the host's stack", async ({
	page,
}) => {
	await renderWidget(page);
	const host = await hostFrame(page, hostOrigin);
	await host.evaluate(() =>
		window.host.reportError(new Error("The card reader is offline")),
	);
	expect(await page.evaluate(() => window.errors)).toEqual([
		"The card reader is offline",
	]);

	const failure = await page.evaluate(async () => {
		try {
			await window.widget.exports?.fail();
			return { message: "resolved", stack: "" };
		} catch (error) {
			const { message, stack = "" } = error as Error;
			return { message, stack };
		}
	});
	expect(failure.message).toBe("The widget failed");
	expect(failure.stack).not.toContain(hostOrigin);
});

test("a popup opens with a content area of the requested size", async ({
	page,
}) => {
	const opened = page.waitForEvent("popup");
	await renderWidget(page, {
		context: "popup",
		dimensions: { width: 640, height: 320 },
	});
	const size = await (await opened).evaluate(() => ({
		width: innerWidth,
		height: innerHeight,
	}));
	// Engines differ by a scrollbar or a toolbar. The 500 by 500 default is
	// further away than that in both directions.
	expect(Math.abs(size.width - 640)).toBeLessThanOrEqual(20);
	expect(Math.abs(size.height - 320)).toBeLessThanOrEqual(80);
});

test("closeAll() closes iframes and popups of every component", async ({
	page,
}) => {
	const opened = page.waitForEvent("popup");
	await renderWidget(page, { context: "popup" });
	const popup = await opened;
	const tracked = await page.evaluate(async (url) => {
		const libraryUrl = "/library.js";
		const { closeAll, create }: Library = await import(libraryUrl);
		const Plain = create({ tag: "browser-live-widget-plain", url });
		// An unfinished render counts too, so nothing here waits for a host.
		const rendering = Plain()
			.render("#mount")
			.catch((error) => error.code);
		const before = Plain.instances.length;
		await closeAll();
		return { before, after: Plain.instances.length, code: await rendering };
	}, `${hostOrigin}/`);
	expect(tracked).toEqual({ before: 1, after: 0, code: "CANCELLED" });
	await expect(page.locator("iframe")).toHaveCount(0);
	await expect.poll(() => popup.isClosed()).toBe(true);
});

test("waves of concurrent widgets keep their own state and leave nothing behind", async ({
	page,
}) => {
	await page.goto(consumerOrigin);
	const waves = await page.evaluate(async (url) => {
		const libraryUrl = "/library.js";
		const { create, prop }: Library = await import(libraryUrl);
		const Component = create({
			tag: "browser-live-widget-wave",
			url,
			props: {
				label: prop.string(),
				onPick: prop.function({
					args: [prop.string()],
					returns: prop.string(),
				}),
			},
			exports: prop.object({
				readLabel: prop.function({ args: [], returns: prop.string() }),
				fail: prop.function({ args: [] }),
			}),
		});
		const results: { labels: unknown[]; tracked: number; frames: number }[] =
			[];
		for (let wave = 0; wave < 4; wave += 1) {
			const labels = await Promise.all(
				Array.from({ length: 5 }, async (_, item) => {
					const mount = document.createElement("div");
					document.body.append(mount);
					const widget = Component({
						label: "initial",
						onPick: (choice) => choice,
					});
					const exported = new Promise<void>((resolve) => {
						widget.event.once("exports", () => resolve());
					});
					await widget.render(mount);
					await exported;
					await widget.updateProps({ label: `${wave}-${item}` });
					const label = await widget.exports?.readLabel();
					await widget.close();
					return label;
				}),
			);
			results.push({
				labels,
				tracked: Component.instances.length,
				frames: document.querySelectorAll("iframe").length,
			});
		}
		return results;
	}, `${hostOrigin}/`);
	expect(waves).toEqual(
		[0, 1, 2, 3].map((wave) => ({
			labels: [0, 1, 2, 3, 4].map((item) => `${wave}-${item}`),
			tracked: 0,
			frames: 0,
		})),
	);
});
