import { expect, type Page, test } from "@playwright/test";
import { closeServers } from "./servers";
import {
	defineWidget,
	expectNothingLeft,
	expectUsable,
	renderWidget,
	startWidgetServers,
	type WidgetPage,
} from "./widget-fixture";

/**
 * What a visitor does with a popup that is already open: reload it, leave its
 * page and come back, download from the page behind it, or open a second one
 * beside it.
 */

declare const window: Window & typeof globalThis & { widget: WidgetPage };

let consumerOrigin: string;
let hostOrigin: string;

test.beforeAll(async () => {
	({ consumerOrigin, hostOrigin } = await startWidgetServers(
		'<!doctype html><div id="mount"></div>',
		{
			"/elsewhere": (_req, res) => {
				res.end("<!doctype html><h1>Another page</h1>");
			},
			"/receipt": (_req, res) => {
				res.setHeader("Content-Disposition", "attachment; filename=r.txt");
				res.end("paid");
			},
		},
	));
});

test.afterAll(closeServers);

async function openWidgetPopup(page: Page): Promise<Page> {
	const [popup, outcome] = await Promise.all([
		page.waitForEvent("popup"),
		renderWidget(page),
	]);
	expect(outcome).toBe("rendered");
	return popup;
}

test("a popup the visitor reloads during an update comes back with the new props", async ({
	page,
}) => {
	await page.goto(consumerOrigin);
	await defineWidget(page, hostOrigin, { context: "popup" });
	const popup = await openWidgetPopup(page);
	await popup.evaluate(() => {
		Object.assign(window, { beforeReload: true });
	});

	const [updated] = await Promise.all([
		page.evaluate(() =>
			window.widget.instance.updateProps({ label: "sent during the reload" }),
		),
		popup.reload(),
	]);
	expect(updated).toBeUndefined();
	// The condition itself: this is a new document.
	expect(await popup.evaluate(() => "beforeReload" in window)).toBe(false);

	await expectUsable(page, hostOrigin, "sent during the reload");
	expect(await page.evaluate(() => window.widget.events)).toEqual([
		"render",
		"rendered",
	]);
	await page.evaluate(() => window.widget.instance.close());
	await expectNothingLeft(page);
});

test("a popup the visitor leaves and returns to has the props of the meantime", async ({
	page,
}) => {
	await page.goto(consumerOrigin);
	await defineWidget(page, hostOrigin, { context: "popup" });
	const popup = await openWidgetPopup(page);

	await popup.goto(`${hostOrigin}/elsewhere`);
	await expect(popup.locator("h1")).toHaveText("Another page");
	// Nobody is there to receive it, so its own outcome is not the point.
	await page.evaluate(() => {
		window.widget.instance
			.updateProps({ label: "changed while away" })
			.catch(() => undefined);
	});
	expect(await page.evaluate(() => window.widget.countInstances())).toBe(1);

	await popup.goBack();
	await expectUsable(page, hostOrigin, "changed while away");
	await page.evaluate(() =>
		window.widget.instance.updateProps({ label: "changed after" }),
	);
	await expectUsable(page, hostOrigin, "changed after");
	expect(await page.evaluate(() => window.widget.events)).toEqual([
		"render",
		"rendered",
	]);
	await page.evaluate(() => window.widget.instance.close());
	await expectNothingLeft(page);
});

test("two popups of one component keep their props, callbacks and closing apart", async ({
	page,
}) => {
	await page.goto(consumerOrigin);
	await defineWidget(page, hostOrigin, { context: "popup" });
	const popups: Page[] = [];
	for (const name of ["left", "right"]) {
		if (name === "right")
			await page.evaluate(() => {
				Object.assign(window, { left: window.widget.instance });
				window.widget.instance = window.widget.createInstance();
			});
		popups.push(await openWidgetPopup(page));
		await page.evaluate(
			(name) =>
				window.widget.instance.updateProps({
					label: name,
					onSave: (value: string) => {
						window.widget.saved.push(`${name}: ${value}`);
					},
				}),
			name,
		);
	}
	const [left, right] = popups as [Page, Page];
	expect(left).not.toBe(right);

	await expect(left.locator("#label")).toHaveText("left");
	await expect(right.locator("#label")).toHaveText("right");
	for (const popup of [left, right]) {
		await popup.locator("#field").fill("typed");
		await popup.locator("#save").click();
	}
	await expect
		.poll(() => page.evaluate(() => window.widget.saved))
		.toEqual(["left: typed", "right: typed"]);

	await page.evaluate(() =>
		(window as unknown as { left: WidgetPage["instance"] }).left.close(),
	);
	await expect.poll(() => left.isClosed()).toBe(true);
	expect(await page.evaluate(() => window.widget.countInstances())).toBe(1);
	await right.locator("#save").click();
	await expect
		.poll(() => page.evaluate(() => window.widget.saved.length))
		.toBe(3);

	await page.evaluate(() => window.widget.instance.close());
	await expectNothingLeft(page);
});

test("a download from the page leaves its open popup working", async ({
	page,
}) => {
	await page.goto(consumerOrigin);
	await defineWidget(page, hostOrigin, { context: "popup" });
	const popup = await openWidgetPopup(page);
	await page.evaluate((url) => {
		const link = document.createElement("a");
		link.id = "receipt";
		link.href = url;
		link.textContent = "Receipt";
		document.body.append(link);
	}, `${hostOrigin}/receipt`);

	// A download starts as a navigation, which closes popups if it completes.
	const [download] = await Promise.all([
		page.waitForEvent("download"),
		page.locator("#receipt").click(),
	]);
	expect(download.suggestedFilename()).toBe("r.txt");

	await page.evaluate(() =>
		window.widget.instance.updateProps({ label: "after the download" }),
	);
	expect(popup.isClosed()).toBe(false);
	await expectUsable(page, hostOrigin, "after the download");
	await page.evaluate(() => window.widget.instance.close());
	await expectNothingLeft(page);
});
