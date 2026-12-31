import { expect, test } from "@playwright/test";
import {
	type ChromiumProcess,
	type ChromiumTab,
	startChromium,
} from "./chromium-process";
import { closeServers } from "./servers";
import {
	defineWidget,
	hostPage,
	renderWidget,
	startWidgetServers,
	type WidgetPage,
} from "./widget-fixture";

/**
 * A visitor who goes to another tab and comes back, and one who leaves the page
 * and returns with Back. Chromium only, started without Playwright's settings:
 * Playwright keeps pages visible in every engine and never restores one from
 * the back/forward cache, so elsewhere these states could only be faked.
 */

declare const window: Window &
	typeof globalThis & { widget: WidgetPage; settled: Promise<string> };

const INIT_TIMEOUT_MS = 1500;

let consumerOrigin: string;
let hostOrigin: string;
let browser: ChromiumProcess;
const heldAnswers: (() => void)[] = [];

test.skip(
	({ browserName }) => browserName !== "chromium",
	"Playwright cannot hide, freeze or restore a page in this engine",
);

test.beforeAll(async () => {
	({ consumerOrigin, hostOrigin } = await startWidgetServers(
		'<!doctype html><button id="open">Open</button><div id="mount"></div>',
		{
			"/held": (_req, res) => {
				heldAnswers.push(() => res.end(hostPage()));
			},
		},
	));
});

test.beforeEach(async () => {
	heldAnswers.length = 0;
	browser = await startChromium();
});

test.afterEach(() => browser.close());
test.afterAll(closeServers);

/** Opens the consumer page in front, next to a tab the visitor can go to. */
async function openTabs(): Promise<{ page: ChromiumTab; other: ChromiumTab }> {
	const other = await browser.openTab();
	const page = await browser.openTab();
	await page.goto(consumerOrigin);
	await expectVisibility(page, "visible");
	return { page, other };
}

/** The condition every test here depends on. */
const expectVisibility = (page: ChromiumTab, state: string) =>
	expect.poll(() => page.evaluate(() => document.visibilityState)).toBe(state);

const expectSaved = (page: ChromiumTab, values: string[]) =>
	expect.poll(() => page.evaluate(() => window.widget.saved)).toEqual(values);

const expectEvents = (page: ChromiumTab, events: string[]) =>
	expect.poll(() => page.evaluate(() => window.widget.events)).toEqual(events);

const update = (page: ChromiumTab, label: string) =>
	page.evaluate(
		(label) => window.widget.instance.updateProps({ label }),
		label,
	);

/** Starts a render without waiting for it. */
const startRender = (page: ChromiumTab) =>
	page.evaluate(() => {
		window.settled = window.widget.instance.render("#mount").then(
			() => "rendered",
			(error: { code: string }) => error.code,
		);
	});

for (const context of ["iframe", "popup"] as const) {
	test(`${context} hidden while it loads is ready with the latest props when the visitor returns`, async () => {
		const { page, other } = await openTabs();
		await defineWidget(page, hostOrigin, {
			path: "/held?echo",
			context,
			initTimeout: INIT_TIMEOUT_MS * 4,
		});
		await startRender(page);
		await expect.poll(() => heldAnswers.length).toBe(1);
		await other.activate();
		await expectVisibility(page, "hidden");
		const updating = update(page, "changed while hidden");
		heldAnswers.shift()?.();

		expect(await page.evaluate(() => window.settled)).toBe("rendered");
		await updating;
		await expectVisibility(page, "hidden");
		await expectSaved(page, ["shown first", "shown changed while hidden"]);

		await page.activate();
		await expectVisibility(page, "visible");
		await update(page, "changed after returning");
		await expectSaved(page, [
			"shown first",
			"shown changed while hidden",
			"shown changed after returning",
		]);
		await expectEvents(page, ["render", "rendered"]);
	});
}

test("a page opened in a background tab renders its widget there", async () => {
	const { page, other } = await openTabs();
	await other.activate();
	await expectVisibility(page, "hidden");
	await defineWidget(page, hostOrigin, { path: "/?echo" });
	expect(await renderWidget(page)).toBe("rendered");
	await expectVisibility(page, "hidden");
	await expectSaved(page, ["shown first"]);

	await page.activate();
	await expectVisibility(page, "visible");
	expect(
		await page.evaluate(() => {
			const iframe = document.querySelector("iframe");
			if (!iframe) return null;
			const { opacity } = getComputedStyle(iframe);
			return { opacity, height: iframe.offsetHeight };
		}),
	).toEqual({ opacity: "1", height: 160 });
});

test("a host that never answers a hidden page fails once, before the visitor returns", async () => {
	const { page, other } = await openTabs();
	await defineWidget(page, hostOrigin, {
		path: "/held",
		initTimeout: INIT_TIMEOUT_MS,
	});
	await startRender(page);
	await expect.poll(() => heldAnswers.length).toBe(1);
	await other.activate();
	await expectVisibility(page, "hidden");
	expect(await page.evaluate(() => window.settled)).toBe("INIT_TIMEOUT");
	await expectVisibility(page, "hidden");

	await page.activate();
	await expectVisibility(page, "visible");
	await expectEvents(page, ["render", "error", "closed"]);
	expect(
		await page.evaluate(() => document.querySelectorAll("iframe").length),
	).toBe(0);
	for (const answer of heldAnswers) answer();
});

test("closing the popup while its opener is hidden is reported once, at once", async () => {
	const { page, other } = await openTabs();
	await defineWidget(page, hostOrigin, { path: "/?echo", context: "popup" });
	expect(await renderWidget(page)).toBe("rendered");
	await other.activate();
	await expectVisibility(page, "hidden");
	await browser.closeWindow(hostOrigin);
	await expectEvents(page, ["render", "rendered", "close", "closed"]);
	await expectVisibility(page, "hidden");
	expect(await page.evaluate(() => window.widget.countInstances())).toBe(0);
	await page.activate();
	await expectEvents(page, ["render", "rendered", "close", "closed"]);
});

test("a widget works again after its page was suspended for longer than initTimeout", async () => {
	const { page, other } = await openTabs();
	await defineWidget(page, hostOrigin, {
		path: "/?echo",
		initTimeout: INIT_TIMEOUT_MS,
	});
	expect(await renderWidget(page)).toBe("rendered");
	await page.evaluate(() => {
		// Shows below that the page really stood still.
		Object.assign(window, { ticks: [performance.now()] });
		const { ticks } = window as unknown as { ticks: number[] };
		setInterval(() => ticks.push(performance.now()), 100);
		document.addEventListener("freeze", () => {
			void window.widget.instance.updateProps({ label: "changed on freeze" });
		});
	});
	await other.activate();
	await expectVisibility(page, "hidden");
	await page.setFrozen(true);
	await new Promise((resolve) => setTimeout(resolve, INIT_TIMEOUT_MS * 1.5));
	await page.setFrozen(false);
	await page.activate();
	await expectVisibility(page, "visible");

	await update(page, "changed after returning");
	await expectSaved(page, [
		"shown first",
		"shown changed on freeze",
		"shown changed after returning",
	]);
	const longestPause = await page.evaluate(() => {
		const { ticks } = window as unknown as { ticks: number[] };
		return Math.max(...ticks.slice(1).map((at, i) => at - (ticks[i] ?? at)));
	});
	expect(longestPause).toBeGreaterThan(INIT_TIMEOUT_MS);
	await expectEvents(page, ["render", "rendered"]);
});

test("a widget suspended while it loads, for longer than initTimeout, still loads", async () => {
	// Once awake, the page waits this long again: enough for a slow machine.
	const initTimeout = INIT_TIMEOUT_MS * 3;
	const { page, other } = await openTabs();
	await defineWidget(page, hostOrigin, {
		path: "/held?echo",
		initTimeout,
	});
	await startRender(page);
	await expect.poll(() => heldAnswers.length).toBe(1);
	const suspendedAt = await page.evaluate(() => {
		// A page that stands still does not count these.
		Object.assign(window, { ticks: 0 });
		setInterval(() => {
			(window as unknown as { ticks: number }).ticks++;
		}, 100);
		return Date.now();
	});
	await other.activate();
	await expectVisibility(page, "hidden");
	await page.setFrozen(true);
	await new Promise((resolve) => setTimeout(resolve, initTimeout + 2000));
	await page.setFrozen(false);
	await page.activate();
	await expectVisibility(page, "visible");
	const { ticks, pausedMs } = await page.evaluate((since) => {
		const { ticks } = window as unknown as { ticks: number };
		return { ticks, pausedMs: Date.now() - since };
	}, suspendedAt);
	expect(pausedMs).toBeGreaterThan(initTimeout + 2000);
	expect(ticks * 100).toBeLessThan(initTimeout);
	// The host answers only now, as after a device wakes up.
	heldAnswers.shift()?.();

	expect(await page.evaluate(() => window.settled)).toBe("rendered");
	await expectSaved(page, ["shown first"]);
	await expectEvents(page, ["render", "rendered"]);
});

test("autoResize catches up with content that grew while the tab was hidden", async () => {
	const { page, other } = await openTabs();
	await defineWidget(page, hostOrigin, { path: "/grows?autoResize" });
	expect(await renderWidget(page)).toBe("rendered");
	const height = () =>
		page.evaluate(() => document.querySelector("iframe")?.offsetHeight ?? 0);
	await expect.poll(height).toBeLessThan(160);
	const before = await height();
	await other.activate();
	await expectVisibility(page, "hidden");
	await update(page, "word ".repeat(400));
	await expectVisibility(page, "hidden");
	await page.activate();
	await expectVisibility(page, "visible");
	await expect.poll(height).toBeGreaterThan(before * 2);
});

test("a page restored with Back keeps its widget running, with one iframe", async () => {
	const { page } = await openTabs();
	await defineWidget(page, hostOrigin, { path: "/?echo" });
	expect(await renderWidget(page)).toBe("rendered");
	await page.evaluate(() => {
		addEventListener("pageshow", (event) =>
			Object.assign(window, { restored: event.persisted }),
		);
	});
	await page.goto(`${consumerOrigin}/next`);
	expect(await page.evaluate(() => "widget" in window)).toBe(false);
	await page.evaluate(() => {
		setTimeout(() => history.back());
	});
	// The condition itself: the page came from the back/forward cache.
	await expect
		.poll(() =>
			page.evaluate(
				() => (window as unknown as { restored?: boolean }).restored,
			),
		)
		.toBe(true);

	await update(page, "changed after returning");
	await expectSaved(page, ["shown first", "shown changed after returning"]);
	await expectEvents(page, ["render", "rendered"]);
	expect(
		await page.evaluate(() => document.querySelectorAll("iframe").length),
	).toBe(1);
	await page.evaluate(() => window.widget.instance.close());
	await expectEvents(page, ["render", "rendered", "close", "closed"]);
});
