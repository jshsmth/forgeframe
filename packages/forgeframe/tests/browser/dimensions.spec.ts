import { expect, type Page, test } from "@playwright/test";
import { closeServers } from "./servers";
import {
	defineWidget,
	expectUsable,
	renderWidget,
	startWidgetServers,
	type WidgetPage,
} from "./widget-fixture";

/**
 * The size a visitor sees for `dimensions` and `resize()` in percentages, and
 * for a widget whose page has unusual text settings. jsdom, without layout,
 * cannot measure either.
 */

declare const window: Window & typeof globalThis & { widget: WidgetPage };

let consumerOrigin: string;
let hostOrigin: string;

test.beforeAll(async () => {
	({ consumerOrigin, hostOrigin } = await startWidgetServers(
		`<!doctype html>
		<div id="mount" style="width: 800px; height: 400px"></div>`,
	));
});

test.afterAll(closeServers);

const measure = (page: Page, selector: string) =>
	page.locator(selector).evaluate((element) => {
		const { width, height } = element.getBoundingClientRect();
		return { width, height };
	});

for (const [name, dimensions, expected] of [
	["percentages", { width: "50%", height: "75%" }, { width: 400, height: 300 }],
	[
		"calc() with percentages",
		{ width: "calc(100% - 20px)", height: 200 },
		{ width: 780, height: 200 },
	],
] as const) {
	test(`${name} size the loader and the widget by the mount, once`, async ({
		page,
	}) => {
		let release: (() => void) | undefined;
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		await page.route(`${hostOrigin}/**`, async (route) => {
			await held;
			await route.continue();
		});
		await page.goto(consumerOrigin);
		await defineWidget(page, hostOrigin, { dimensions });
		const outcome = renderWidget(page);
		await expect(page.locator("#mount > div > div")).toBeVisible();
		expect(await measure(page, "#mount > div > div")).toEqual(expected);

		release?.();
		expect(await outcome).toBe("rendered");
		expect(await measure(page, "iframe")).toEqual(expected);
		expect(await measure(page, "#mount > div")).toEqual(expected);

		await page.evaluate(() =>
			window.widget.instance.resize({ width: "25%", height: "50%" }),
		);
		expect(await measure(page, "iframe")).toEqual({ width: 200, height: 200 });

		// The widget follows its mount, as a percentage must.
		await page.locator("#mount").evaluate((mount) => {
			mount.style.width = "1000px";
		});
		expect(await measure(page, "iframe")).toEqual({ width: 250, height: 200 });
		await expectUsable(page, hostOrigin, "first");
	});
}

for (const css of [
	"line-height: 80px",
	"line-height: 120px",
	"font-size: 60px; line-height: 2",
	"text-indent: 40px",
]) {
	test(`a small widget is wholly visible in a page area with ${css}`, async ({
		page,
	}) => {
		await page.goto(consumerOrigin);
		await page.locator("#mount").evaluate((mount, css) => {
			mount.style.cssText = css;
		}, css);
		await defineWidget(page, hostOrigin, {
			dimensions: { width: 200, height: 40 },
		});
		expect(await renderWidget(page)).toBe("rendered");

		// The container clips whatever lies outside it.
		const place = (selector: string) =>
			page.locator(selector).evaluate((element) => {
				const { x, y, width, height } = element.getBoundingClientRect();
				return { x, y, width, height };
			});
		expect(await place("iframe")).toEqual(await place("#mount > div"));
		expect(await measure(page, "iframe")).toEqual({ width: 200, height: 40 });
	});
}
