import type { IncomingMessage, ServerResponse } from "node:http";
import { expect, type Page, test } from "@playwright/test";
import { closeServers } from "./servers";
import {
	defineWidget,
	expectNothingLeft,
	expectUsable,
	HOST_SCRIPT,
	hostPage,
	renderWidget,
	startWidgetServers,
	type WidgetPage,
	widgetDocument,
} from "./widget-fixture";

/**
 * A host on a slow or broken network. The host server holds, fails or cuts off
 * its answers, so the browser meets the same conditions as on a real network.
 */

declare const window: Window & typeof globalThis & { widget: WidgetPage };

const INIT_TIMEOUT_MS = 1500;
const CONTEXTS = ["iframe", "popup"] as const;

let consumerOrigin: string;
let hostOrigin: string;
/** Answers the host server holds, by path, until the test releases them. */
const held = new Map<string, () => void>();
/** Requests the host server has received, by path. */
const requested: string[] = [];
let recovered = false;

/** Holds an answer until `release(path)`. */
function hold(req: IncomingMessage, answer: () => void): void {
	const path = req.url ?? "/";
	requested.push(path);
	held.set(path, answer);
}

function release(path: string): void {
	const answer = held.get(path);
	if (!answer) throw new Error(`Nothing is held at ${path}`);
	held.delete(path);
	answer();
}

/** Fails until the test sets `recovered`, as a server does that comes back. */
const unlessRecovered =
	(body: string, fail: (req: IncomingMessage, res: ServerResponse) => void) =>
	(req: IncomingMessage, res: ServerResponse): void => {
		requested.push(req.url ?? "/");
		if (req.url?.endsWith(".js"))
			res.setHeader("Content-Type", "text/javascript");
		if (recovered) res.end(body);
		else fail(req, res);
	};

/** Starts an answer, waits until the browser has a part, then drops it. */
function cutOff(res: ServerResponse, start: string): void {
	res.write(start, () => {
		setTimeout(() => res.destroy(), 50);
	});
}

test.beforeAll(async () => {
	({ consumerOrigin, hostOrigin } = await startWidgetServers(
		'<!doctype html><button id="open">Open</button><div id="mount"></div>',
		{
			"/held-page": (req, res) => hold(req, () => res.end(hostPage())),
			"/held-script": (req, res) => {
				requested.push(req.url ?? "/");
				res.end(hostPage('<script type="module" src="/held.js"></script>'));
			},
			"/held.js": (req, res) =>
				hold(req, () => {
					res.setHeader("Content-Type", "text/javascript");
					res.end(HOST_SCRIPT);
				}),
			"/server-error": unlessRecovered(hostPage(), (_req, res) => {
				res.statusCode = 500;
				res.end("<!doctype html><p>Internal server error</p>");
			}),
			"/cut-off-page": unlessRecovered(hostPage(), (_req, res) =>
				cutOff(res, "<!doctype html><p>The first half of the page"),
			),
			"/refused": unlessRecovered(hostPage(), (req) => req.socket.destroy()),
			"/failing-script": (_req, res) =>
				res.end(hostPage('<script type="module" src="/failing.js"></script>')),
			"/failing.js": unlessRecovered(HOST_SCRIPT, (_req, res) => {
				res.statusCode = 503;
				res.end();
			}),
			"/cut-off-script": (_req, res) =>
				res.end(hostPage('<script type="module" src="/cut-off.js"></script>')),
			"/cut-off.js": unlessRecovered(HOST_SCRIPT, (_req, res) => {
				res.setHeader("Content-Length", HOST_SCRIPT.length);
				cutOff(res, HOST_SCRIPT.slice(0, HOST_SCRIPT.length / 2));
			}),
		},
	));
});

test.beforeEach(() => {
	held.clear();
	requested.length = 0;
	recovered = false;
});

test.afterAll(closeServers);

const waitForRequest = (path: string) =>
	expect.poll(() => requested).toContain(path);

const lifecycle = (page: Page) =>
	page.evaluate(() => [...window.widget.events]);

const makeNewInstance = (page: Page) =>
	page.evaluate(() => {
		window.widget.instance = window.widget.createInstance();
	});

for (const context of CONTEXTS) {
	for (const { what, path, heldPath } of [
		{ what: "page", path: "/held-page", heldPath: "/held-page" },
		{ what: "script", path: "/held-script", heldPath: "/held.js" },
	]) {
		test(`${context} whose ${what} arrives just before initTimeout renders with the latest props`, async ({
			page,
		}) => {
			await page.goto(consumerOrigin);
			await defineWidget(page, hostOrigin, {
				path,
				context,
				initTimeout: INIT_TIMEOUT_MS * 4,
			});
			const outcome = renderWidget(page);
			await waitForRequest(heldPath);
			const update = page.evaluate(() =>
				window.widget.instance.updateProps({ label: "changed while loading" }),
			);
			// Late, but with room for a busy machine to finish the handshake.
			await page.waitForTimeout(INIT_TIMEOUT_MS * 2);
			expect(await lifecycle(page)).toEqual(["render"]);
			release(heldPath);

			expect(await outcome).toBe("rendered");
			await update;
			await expectUsable(page, hostOrigin, "changed while loading");
			expect(await lifecycle(page)).toEqual(["render", "rendered"]);
		});

		test(`${context} whose ${what} arrives after initTimeout fails once and stays closed`, async ({
			page,
		}) => {
			await page.goto(consumerOrigin);
			await defineWidget(page, hostOrigin, {
				path,
				context,
				initTimeout: INIT_TIMEOUT_MS,
			});
			const outcome = renderWidget(page);
			await waitForRequest(heldPath);
			expect(await outcome).toBe("INIT_TIMEOUT");
			release(heldPath);

			await expectNothingLeft(page);
			expect(await lifecycle(page)).toEqual(["render", "error", "closed"]);
			expect(
				await page.evaluate(() =>
					window.widget.instance
						.updateProps({ label: "too late" })
						.then(String, (error: { code: string }) => error.code),
				),
			).toBe("CLOSED");
		});
	}

	for (const { what, path, failedPath = path } of [
		{ what: "an error page", path: "/server-error" },
		{
			what: "a script that fails",
			path: "/failing-script",
			failedPath: "/failing.js",
		},
		{ what: "half a page", path: "/cut-off-page" },
		{
			what: "half a script",
			path: "/cut-off-script",
			failedPath: "/cut-off.js",
		},
		{ what: "a refused connection", path: "/refused" },
	]) {
		test(`${context} that gets ${what} fails with INIT_TIMEOUT, and a retry works`, async ({
			page,
		}) => {
			await page.goto(consumerOrigin);
			await defineWidget(page, hostOrigin, {
				path,
				context,
				initTimeout: INIT_TIMEOUT_MS,
			});
			expect(await renderWidget(page)).toBe("INIT_TIMEOUT");
			expect(requested).toContain(failedPath);
			expect(await lifecycle(page)).toEqual(["render", "error", "closed"]);
			await expectNothingLeft(page);

			recovered = true;
			await makeNewInstance(page);
			expect(await renderWidget(page)).toBe("rendered");
			await expectUsable(page, hostOrigin, "first");
		});
	}

	test(`${context} opened offline fails, works once back online, and keeps updating offline`, async ({
		page,
	}) => {
		await page.goto(consumerOrigin);
		await defineWidget(page, hostOrigin, {
			context,
			initTimeout: INIT_TIMEOUT_MS,
		});
		await page.context().setOffline(true);
		// The condition itself: the browser cannot reach a server.
		expect(
			await page.evaluate(() =>
				fetch("/", { cache: "no-store" }).then(
					() => true,
					() => false,
				),
			),
		).toBe(false);
		expect(await renderWidget(page)).toBe("INIT_TIMEOUT");
		await expectNothingLeft(page);

		await page.context().setOffline(false);
		await makeNewInstance(page);
		expect(await renderWidget(page)).toBe("rendered");
		await page.context().setOffline(true);
		await page.evaluate(() =>
			window.widget.instance.updateProps({ label: "changed offline" }),
		);
		await expectUsable(page, hostOrigin, "changed offline");
	});

	test(`an update sent while the ${context}'s host slowly reloads reaches the new page`, async ({
		page,
	}) => {
		await page.goto(consumerOrigin);
		await defineWidget(page, hostOrigin, { path: "/held-page", context });
		const outcome = renderWidget(page);
		await waitForRequest("/held-page");
		release("/held-page");
		expect(await outcome).toBe("rendered");
		await expectUsable(page, hostOrigin, "first");

		requested.length = 0;
		const host = await widgetDocument(page, hostOrigin);
		await host.evaluate(() => location.reload()).catch(() => undefined);
		await waitForRequest("/held-page");
		const update = page.evaluate(() =>
			window.widget.instance
				.updateProps({ label: "changed during the reload" })
				.then(
					() => "applied",
					(error: { code: string }) => error.code,
				),
		);
		release("/held-page");
		expect(await update).toBe("applied");
		await expectUsable(page, hostOrigin, "changed during the reload");
		expect(await lifecycle(page)).toEqual(["render", "rendered"]);
	});
}

for (const context of CONTEXTS) {
	test(`${context} that loads while the page shows a dialog for longer than initTimeout still loads`, async ({
		page,
	}) => {
		await page.goto(consumerOrigin);
		await defineWidget(page, hostOrigin, {
			path: "/held-page",
			context,
			initTimeout: INIT_TIMEOUT_MS,
		});
		const rendering = renderWidget(page);
		await expect.poll(() => held.has("/held-page")).toBe(true);
		const dialog = page.waitForEvent("dialog");
		await page.evaluate(() => {
			setTimeout(() => {
				const openedAt = performance.now();
				alert("Read this first");
				Object.assign(window, { dialogMs: performance.now() - openedAt });
			});
		});
		const shown = await dialog;
		await new Promise((resolve) => setTimeout(resolve, INIT_TIMEOUT_MS + 1500));
		await shown.accept();
		// The condition itself: the dialog held the page for that long. WebKit
		// also stops the timer meanwhile, so it needs no extension.
		await expect
			.poll(() =>
				page.evaluate(
					() => (window as unknown as { dialogMs?: number }).dialogMs ?? 0,
				),
			)
			.toBeGreaterThan(INIT_TIMEOUT_MS + 1000);
		release("/held-page");

		expect(await rendering).toBe("rendered");
		await expectUsable(page, hostOrigin, "first");
	});
}
