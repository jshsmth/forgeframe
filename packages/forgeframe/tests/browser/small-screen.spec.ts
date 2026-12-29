import { expect, type Page, test } from "@playwright/test";
import { closeServers } from "./servers";
import {
	defineWidget,
	expectUsable,
	renderWidget,
	startWidgetServers,
	type WidgetPage,
	widgetDocument,
} from "./widget-fixture";

/**
 * A widget on a phone-sized page that is turned, zoomed and narrowed while it
 * is open. The viewport and the zoom are set by the test: no engine here can
 * turn a device, open its keyboard, or pinch to zoom.
 */

declare const window: Window & typeof globalThis & { widget: WidgetPage };

const PORTRAIT = { width: 390, height: 844 };
const LANDSCAPE = { width: 844, height: 390 };
const PAGE_MARGIN = 16;

let consumerOrigin: string;
let hostOrigin: string;

test.beforeAll(async () => {
	({ consumerOrigin, hostOrigin } = await startWidgetServers(
		`<!doctype html>
		<meta name="viewport" content="width=device-width, initial-scale=1">
		<style>body { margin: ${PAGE_MARGIN / 2}px }</style><div id="mount"></div>`,
	));
});

test.afterAll(closeServers);

/** Renders at full width with text that wraps, so the height needs the width. */
async function openWidget(page: Page): Promise<void> {
	await page.setViewportSize(PORTRAIT);
	await page.goto(consumerOrigin);
	await defineWidget(page, hostOrigin, {
		path: "/?autoResize",
		dimensions: { width: "100%", height: 50 },
	});
	expect(await renderWidget(page)).toBe("rendered");
	const widget = await widgetDocument(page, hostOrigin);
	await widget.locator("#content").evaluate((content) => {
		content.textContent = "words that wrap ".repeat(60);
	});
}

/** Sizes in the widget's own CSS pixels, which a zoomed page scales. */
const measure = async (page: Page) => {
	const widget = await widgetDocument(page, hostOrigin);
	return widget.evaluate(() => ({
		width: window.innerWidth,
		clipped: document.documentElement.offsetHeight - window.innerHeight,
		height: window.innerHeight,
	}));
};

async function expectFitsWidth(page: Page, width: number): Promise<number> {
	await expect.poll(() => measure(page)).toMatchObject({ width, clipped: 0 });
	return (await measure(page)).height;
}

test("a widget follows the phone as it is turned again and again", async ({
	page,
}) => {
	await openWidget(page);
	const upright = await expectFitsWidth(page, PORTRAIT.width - PAGE_MARGIN);
	const widget = await widgetDocument(page, hostOrigin);
	await widget.locator("#field").fill("half typed");
	for (let turn = 0; turn < 3; turn++) {
		await page.setViewportSize(LANDSCAPE);
		// The condition itself: the widget's page sees the new shape.
		const sideways = await expectFitsWidth(page, LANDSCAPE.width - PAGE_MARGIN);
		expect(sideways).toBeLessThan(upright);
		await page.setViewportSize(PORTRAIT);
		expect(await expectFitsWidth(page, PORTRAIT.width - PAGE_MARGIN)).toBe(
			upright,
		);
	}
	// What the visitor typed is kept, because the widget never reloaded.
	await expect(widget.locator("#field")).toHaveValue("half typed");
	await expectUsable(page, hostOrigin, "first");
});

test("a widget fits its content while the page is zoomed, and after", async ({
	page,
}) => {
	await openWidget(page);
	const normal = await expectFitsWidth(page, PORTRAIT.width - PAGE_MARGIN);
	await page.evaluate(() => {
		document.documentElement.style.zoom = "1.5";
	});
	await expect
		.poll(async () => (await measure(page)).height)
		.toBeGreaterThan(normal);
	// Rounding at a fractional zoom may leave a pixel, but never hide text.
	await expect
		.poll(async () => (await measure(page)).clipped)
		.toBeLessThanOrEqual(1);
	// Playwright aims beside an element in the iframe of a zoomed page, so the
	// position is worked out here.
	const widget = await widgetDocument(page, hostOrigin);
	await widget.locator("#field").fill("typed while zoomed");
	const button = await widget
		.locator("#save")
		.evaluate((element) => element.getBoundingClientRect().toJSON());
	const iframe = await page
		.locator("iframe")
		.evaluate((element) => element.getBoundingClientRect().toJSON());
	await page.mouse.click(
		iframe.x + (button.x + button.width / 2) * 1.5,
		iframe.y + (button.y + button.height / 2) * 1.5,
	);
	await expect
		.poll(() => page.evaluate(() => window.widget.saved))
		.toEqual(["typed while zoomed"]);

	await page.evaluate(() => {
		document.documentElement.style.zoom = "";
	});
	expect(await expectFitsWidth(page, PORTRAIT.width - PAGE_MARGIN)).toBe(
		normal,
	);
});

test("a widget ends at the right height after its page is narrowed step by step", async ({
	page,
}) => {
	await openWidget(page);
	const warnings: string[] = [];
	page.on("console", (message) => {
		if (message.text().includes("autoResize")) warnings.push(message.text());
	});
	for (let width = 844; width >= 320; width -= 12)
		await page.setViewportSize({ width, height: 844 });
	await page.setViewportSize({ width: 320, height: 844 });
	await expectFitsWidth(page, 320 - PAGE_MARGIN);
	expect(warnings).toEqual([]);
	await expectUsable(page, hostOrigin, "first");
});
