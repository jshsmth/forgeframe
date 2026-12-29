import { expect, type Page, test } from "@playwright/test";
import { closeServers } from "./servers";
import {
	defineWidget,
	expectNothingLeft,
	expectUsable,
	renderWidget,
	startWidgetServers,
	type WidgetPage,
	widgetDocument,
} from "./widget-fixture";

/**
 * Back, Forward and in-page navigation with a widget open. Playwright reloads a
 * page it goes back to; `background-tab.spec.ts` covers one restored from the
 * back/forward cache.
 */

declare const window: Window &
	typeof globalThis & { widget: WidgetPage; settled: Promise<string> };

let consumerOrigin: string;
let hostOrigin: string;
const heldAnswers: (() => void)[] = [];

test.beforeAll(async () => {
	({ consumerOrigin, hostOrigin } = await startWidgetServers(
		'<!doctype html><main><div id="mount"></div></main>',
		{
			"/held": (_req, res) => {
				heldAnswers.push(() =>
					res.end("<!doctype html><p>No host starts here</p>"),
				);
			},
		},
	));
});

test.beforeEach(() => {
	heldAnswers.length = 0;
});

test.afterAll(closeServers);

const lifecycle = (page: Page) => page.evaluate(() => window.widget.events);

test("opening and closing a widget adds nothing to the page's history", async ({
	page,
}) => {
	await page.goto(`${consumerOrigin}/previous`);
	await page.goto(`${consumerOrigin}/shop`);
	const before = await page.evaluate(() => history.length);
	await defineWidget(page, hostOrigin);
	expect(await renderWidget(page)).toBe("rendered");
	await expectUsable(page, hostOrigin, "first");
	expect(await page.evaluate(() => history.length)).toBe(before);
	await page.evaluate(() => window.widget.instance.close());
	expect(await page.evaluate(() => history.length)).toBe(before);

	await page.goBack();
	await expect(page).toHaveURL(`${consumerOrigin}/previous`);
});

for (const context of ["iframe", "popup"] as const) {
	test(`Back inside the ${context} reconnects its first page with the latest props`, async ({
		page,
	}) => {
		await page.goto(consumerOrigin);
		await defineWidget(page, hostOrigin, { path: "/step-1", context });
		expect(await renderWidget(page)).toBe("rendered");
		const first = await widgetDocument(page, `${hostOrigin}/step-1`);
		await expectUsable(page, hostOrigin, "first");
		await first.evaluate(() => {
			location.href = "/step-2";
		});
		const second = await widgetDocument(page, `${hostOrigin}/step-2`);
		await expect(second.locator("#label")).toHaveText("first");
		await page.evaluate(() =>
			window.widget.instance.updateProps({ label: "changed on step 2" }),
		);
		await expect(second.locator("#label")).toHaveText("changed on step 2");

		await second
			.evaluate(() => {
				history.back();
			})
			.catch(() => undefined);
		await widgetDocument(page, `${hostOrigin}/step-1`);
		await expectUsable(page, hostOrigin, "changed on step 2");
		await page.evaluate(() =>
			window.widget.instance.updateProps({ label: "changed after Back" }),
		);
		await expectUsable(page, hostOrigin, "changed after Back");
		expect(await lifecycle(page)).toEqual(["render", "rendered"]);
	});
}

test("a route change that replaces the page's content cancels an iframe that loads", async ({
	page,
}) => {
	await page.goto(`${consumerOrigin}/shop`);
	await defineWidget(page, hostOrigin, { path: "/held" });
	const outcome = renderWidget(page);
	await expect.poll(() => heldAnswers.length).toBe(1);
	await page.evaluate(() => {
		history.pushState(null, "", "/account");
		document.querySelector("main")?.replaceChildren("Account");
	});
	expect(await outcome).toBe("CANCELLED");
	expect(await lifecycle(page)).toEqual(["render", "close", "closed"]);
	await expectNothingLeft(page);
	for (const answer of heldAnswers) answer();
});

test("a route change while a popup loads leaves the popup working", async ({
	page,
}) => {
	await page.goto(`${consumerOrigin}/shop`);
	await defineWidget(page, hostOrigin, { context: "popup" });
	await page.evaluate(() => {
		window.settled = window.widget.instance.render("#mount").then(
			() => "rendered",
			(error: { code: string }) => error.code,
		);
		history.pushState(null, "", "/account");
		document.querySelector("main")?.replaceChildren("Account");
	});
	expect(await page.evaluate(() => window.settled)).toBe("rendered");
	await expectUsable(page, hostOrigin, "first");
	expect(await lifecycle(page)).toEqual(["render", "rendered"]);
});
