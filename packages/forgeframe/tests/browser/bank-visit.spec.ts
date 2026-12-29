import { createServer } from "node:http";
import { expect, test } from "@playwright/test";
import { closeServers, listen } from "./servers";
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
 * A widget that sends the visitor to a page of a third origin, which sends them
 * back to another page of the widget, as a bank check or a sign-in does.
 */

declare const window: Window &
	typeof globalThis & { widget: WidgetPage; updated?: string };

let consumerOrigin: string;
let hostOrigin: string;
let bankOrigin: string;

test.beforeAll(async () => {
	({ consumerOrigin, hostOrigin } = await startWidgetServers(
		'<!doctype html><div id="mount"></div>',
	));
	bankOrigin = await listen(
		createServer((_req, res) => {
			res.setHeader("Content-Type", "text/html");
			res.end(`<!doctype html><h1>Your bank</h1>
				<a href="${hostOrigin}/returned">Confirm</a>`);
		}),
	);
});

test.afterAll(closeServers);

for (const context of ["iframe", "popup"] as const) {
	test(`${context} that visits a bank and returns has the latest props and working callbacks`, async ({
		page,
	}) => {
		await page.goto(consumerOrigin);
		await defineWidget(page, hostOrigin, { context });
		expect(await renderWidget(page)).toBe("rendered");
		const start = await widgetDocument(page, hostOrigin);
		// The navigation can discard the page before it answers.
		await start
			.evaluate((url) => {
				location.href = url;
			}, bankOrigin)
			.catch(() => undefined);

		const bank = await widgetDocument(page, bankOrigin);
		await expect(bank.locator("h1")).toHaveText("Your bank");
		// The bank cannot answer, so the update waits for the widget's return.
		await page.evaluate(() => {
			window.widget.instance.updateProps({ label: "at the bank" }).then(
				() => {
					window.updated = "resolved";
				},
				(error: { code: string }) => {
					window.updated = error.code;
				},
			);
		});
		await bank.locator("a").click();

		await widgetDocument(page, `${hostOrigin}/returned`);
		await expectUsable(page, hostOrigin, "at the bank");
		await expect
			.poll(() => page.evaluate(() => window.updated))
			.toBe("resolved");
		expect(await page.evaluate(() => window.widget.events)).toEqual([
			"render",
			"rendered",
		]);
		await page.evaluate(() => window.widget.instance.close());
		await expectNothingLeft(page);
	});
}
