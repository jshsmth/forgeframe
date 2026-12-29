import { createServer } from "node:http";
import { expect, type Page, test } from "@playwright/test";
import type { ComponentInstance } from "../../src/types";
import { holdNavigation } from "./hold-navigation";
import { hostFrame } from "./host-frame";
import { buildLibrary } from "./library-build";
import { closeServers, listen } from "./servers";

/**
 * The consumer page moves a rendered iframe to another parent. The browser
 * then gives the iframe a new window and loads its `src` again, unless the page
 * uses `moveBefore()`. jsdom does not reload a moved iframe.
 */

type Props = { count: number; label?: string; onPing: () => number };
type Exports = { read(): Promise<number>; hang(): Promise<void> };

interface MovedFrameGlobals {
	instance: ComponentInstance<Props, Props, Exports>;
	/** Every lifecycle event after `render`, with an error's code. */
	events: string[];
	rendering: Promise<string>;
	/** Settles a promise to `ok` or its error's code and message. */
	settle(promise: Promise<unknown> | undefined): Promise<string>;
	update?: Promise<string>;
	call?: Promise<string>;
	// Host page.
	count: number;
	ping(): Promise<number>;
	resize(): Promise<void>;
	documentId: number;
}

declare const window: Window & typeof globalThis & MovedFrameGlobals;

let consumerOrigin: string;
let hostOrigin: string;

test.beforeAll(async () => {
	const library = await buildLibrary();
	const serve = (html: () => string) =>
		listen(
			createServer((req, res) => {
				const script = library.get(req.url ?? "/");
				res.setHeader("Content-Type", script ? "text/javascript" : "text/html");
				res.end(script ?? html());
			}),
		);
	consumerOrigin = await serve(
		() =>
			'<!doctype html><div id="mount"><div id="inner"></div></div><div id="other"></div>',
	);
	hostOrigin = await serve(
		() => `<!doctype html><script type="module">
		import {initHost,prop} from "/library.js";
		window.documentId = Math.random();
		const host = initHost({
			props: {count:prop.number(), label:prop.string().optional(), onPing:prop.function({args:[],returns:prop.number()})},
			consumerOrigins: "${consumerOrigin}",
		});
		const props = await host.ready;
		window.count = props.count;
		window.ping = () => props.onPing();
		window.resize = () => host.resize({height: 321});
		host.onProps((next) => { window.count = next.count; });
		await host.export({ read: () => window.count, hang: () => new Promise(() => {}) });
		</script>`,
	);
});

test.afterAll(closeServers);

async function startRender(
	page: Page,
	method: "GET" | "POST" = "GET",
): Promise<void> {
	await page.goto(consumerOrigin);
	await page.evaluate(
		async ({ hostOrigin, method }) => {
			const libraryUrl = "/library.js";
			const { create, prop } = await import(libraryUrl);
			let pings = 0;
			window.events = [];
			window.instance = create({
				tag: "browser-moved-frame",
				url: hostOrigin,
				initTimeout: 8_000,
				dimensions: { width: 320, height: 180 },
				props: {
					count: prop.number(),
					label: {
						schema: prop.string().optional(),
						...(method === "POST" ? { bodyParam: true } : {}),
					},
					onPing: prop.function({ args: [], returns: prop.number() }),
				},
			})({ count: 1, label: "first", onPing: () => ++pings });
			for (const name of ["rendered", "close", "closed"] as const)
				window.instance.event.on(name, () => {
					window.events.push(name);
				});
			window.instance.event.on("error", (error: Error & { code?: string }) => {
				window.events.push(`error ${error.code}`);
			});
			window.settle = async (promise) => {
				try {
					await promise;
					return "ok";
				} catch (error) {
					const { code, message } = error as Error & { code?: string };
					return `${code}: ${message}`;
				}
			};
			window.rendering = window.settle(window.instance.render("#inner"));
		},
		{ hostOrigin, method },
	);
}

async function rendered(
	page: Page,
	method: "GET" | "POST" = "GET",
): Promise<void> {
	await startRender(page, method);
	expect(await page.evaluate(() => window.rendering)).toBe("ok");
	await expect
		.poll(() => page.evaluate(() => window.instance.exports !== undefined))
		.toBe(true);
}

/** Moves the iframe itself, or the container it was rendered into. */
function move(page: Page, what: "iframe" | "container"): Promise<void> {
	return page.evaluate((what) => {
		const moved = document.querySelector(
			what === "iframe" ? "iframe" : "#inner",
		);
		if (!moved) throw new Error("Nothing to move");
		document.querySelector("#other")?.append(moved);
	}, what);
}

/** Expects the connected host to have `count` and working calls both ways. */
async function expectConnected(page: Page, count: number): Promise<void> {
	await expect
		.poll(() =>
			// Exports of the previous document reject until the new host connects.
			page.evaluate(() => window.instance.exports?.read().catch(() => "gone")),
		)
		.toBe(count);
	const host = await hostFrame(page, hostOrigin);
	expect(await host.evaluate(() => window.ping())).toBeGreaterThan(0);
	await host.evaluate(() => window.resize());
	expect(
		await page.evaluate(() => document.querySelector("iframe")?.style.height),
	).toBe("321px");
}

for (const what of ["iframe", "container"] as const) {
	test(`moving the ${what} reconnects the reloaded host with the latest props`, async ({
		page,
	}) => {
		await rendered(page);
		const navigation = await holdNavigation(page, `${hostOrigin}/`);
		await page.evaluate(() => {
			window.call = window.settle(window.instance.exports?.hang());
		});
		await move(page, what);
		// The update waits for the reloaded host instead of reporting success.
		await page.evaluate(() => {
			window.events.length = 0;
			window.update = window
				.settle(window.instance.updateProps({ count: 2 }))
				.then((outcome) => {
					window.events.push(`updated ${outcome}`);
					return outcome;
				});
		});
		expect(await page.evaluate(() => window.call)).toMatch(/^CLOSED: /);
		await expect.poll(navigation.requested).toBe(true);
		expect(await page.evaluate(() => window.events)).toEqual([]);
		navigation.release();

		expect(await page.evaluate(() => window.update)).toBe("ok");
		await expectConnected(page, 2);
		await page.evaluate(() => window.instance.updateProps({ count: 3 }));
		await expectConnected(page, 3);

		// A second move recovers too.
		await move(page, what);
		await expectConnected(page, 3);
		expect(await page.evaluate(() => window.events)).toEqual(["updated ok"]);
		await page.evaluate(() => window.instance.close());
		expect(await page.evaluate(() => window.events)).toEqual([
			"updated ok",
			"close",
			"closed",
		]);
		expect(await page.locator("iframe").count()).toBe(0);
	});
}

test("an update in flight when the iframe moves resolves with the new host", async ({
	page,
}) => {
	await rendered(page);
	await page.evaluate(() => {
		window.update = window.settle(window.instance.updateProps({ count: 2 }));
		const iframe = document.querySelector("iframe");
		if (iframe) document.querySelector("#other")?.append(iframe);
	});
	expect(await page.evaluate(() => window.update)).toBe("ok");
	await expectConnected(page, 2);
});

test("an iframe removed and inserted later reconnects with the latest props", async ({
	page,
}) => {
	await rendered(page);
	await page.evaluate(async () => {
		const inner = document.querySelector("#inner");
		inner?.remove();
		await window.instance.updateProps({ count: 2 });
		if (inner) document.querySelector("#other")?.append(inner);
	});
	await expectConnected(page, 2);
});

test("moving the iframe while it loads still completes the render", async ({
	page,
}) => {
	const navigation = await holdNavigation(page, `${hostOrigin}/`);
	await startRender(page);
	await expect.poll(navigation.requested).toBe(true);
	await move(page, "container");
	navigation.release();
	expect(await page.evaluate(() => window.rendering)).toBe("ok");
	await expectConnected(page, 1);
	expect(await page.evaluate(() => window.events)).toEqual(["rendered"]);
});

test("a move made by a close listener does not report a failure", async ({
	page,
}) => {
	await rendered(page, "POST");
	const events = await page.evaluate(async () => {
		window.events.length = 0;
		window.instance.event.on("close", () => {
			const iframe = document.querySelector("iframe");
			if (iframe) document.querySelector("#other")?.append(iframe);
		});
		await window.instance.close();
		await new Promise((resolve) => setTimeout(resolve, 200));
		return window.events;
	});
	expect(events).toEqual(["close", "closed"]);
});

test("moving a POST iframe reports CLOSED, because the browser cannot repeat the request", async ({
	page,
}) => {
	await rendered(page, "POST");
	await page.evaluate(() => {
		window.events.length = 0;
	});
	// One update is still in flight when the iframe moves, and one follows it.
	const updates = await page.evaluate(async () => {
		const start = performance.now();
		const before = window.settle(window.instance.updateProps({ count: 2 }));
		const inner = document.querySelector("#inner");
		if (inner) document.querySelector("#other")?.append(inner);
		const after = window.settle(window.instance.updateProps({ count: 3 }));
		const outcomes = await Promise.all([before, after]);
		return { outcomes, elapsed: performance.now() - start };
	});
	for (const outcome of updates.outcomes)
		expect(outcome).toMatch(/^CLOSED: The iframe .* was moved/);
	// Not the 10-second acknowledgement timeout.
	expect(updates.elapsed).toBeLessThan(5_000);
	expect(await page.evaluate(() => window.events)).toEqual(["error CLOSED"]);
	expect(
		await page.evaluate(() =>
			window.settle(window.instance.updateProps({ count: 2 })),
		),
	).toMatch(/^CLOSED: The iframe .* was moved/);
	await page.evaluate(() => window.instance.close());
	expect(await page.evaluate(() => window.events)).toEqual([
		"error CLOSED",
		"close",
		"closed",
	]);
});

test("moving a POST iframe while it loads rejects the render at once", async ({
	page,
}) => {
	const navigation = await holdNavigation(page, `${hostOrigin}/`);
	await startRender(page, "POST");
	await expect.poll(navigation.requested).toBe(true);
	await move(page, "container");
	expect(await page.evaluate(() => window.rendering)).toMatch(
		/^CLOSED: The iframe .* was moved/,
	);
	navigation.release();
	expect(await page.evaluate(() => window.events)).toEqual([
		"error CLOSED",
		"closed",
	]);
});

test("moveBefore keeps the running host session", async ({ page }) => {
	await rendered(page);
	const supported = await page.evaluate(
		() => "moveBefore" in Element.prototype,
	);
	test.skip(!supported, "This engine has no moveBefore()");
	const host = await hostFrame(page, hostOrigin);
	const documentId = await host.evaluate(() => window.documentId);
	await page.evaluate(() => {
		const inner = document.querySelector("#inner");
		const other = document.querySelector("#other") as
			| (Element & { moveBefore(node: Node, child: Node | null): void })
			| null;
		if (inner) other?.moveBefore(inner, null);
	});
	await page.evaluate(() => window.instance.updateProps({ count: 2 }));
	expect(await host.evaluate(() => window.count)).toBe(2);
	expect(await host.evaluate(() => window.documentId)).toBe(documentId);
	await expectConnected(page, 2);
});
