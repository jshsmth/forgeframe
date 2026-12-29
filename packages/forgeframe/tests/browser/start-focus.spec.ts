import { expect, test } from "@playwright/test";
import { closeServers } from "./servers";
import {
	defineWidget,
	HOST_SCRIPT,
	hostPage,
	renderWidget,
	startWidgetServers,
	widgetDocument,
} from "./widget-fixture";

/**
 * A widget that takes the visitor's focus as it starts, while its iframe is
 * still concealed behind the loading content.
 */

let consumerOrigin: string;
let hostOrigin: string;

test.beforeAll(async () => {
	({ consumerOrigin, hostOrigin } = await startWidgetServers(
		'<!doctype html><input id="search"><div id="mount"></div>',
		{
			"/": (_req, res) => {
				res.end(
					hostPage(`<script type="module">${HOST_SCRIPT}
						await host.focus();
						document.querySelector("#field").focus();
						window.asked = true;
					</script>`),
				);
			},
		},
	));
});

test.afterAll(closeServers);

test("a widget that focuses its field at start gets what the visitor types next", async ({
	browserName,
	page,
}) => {
	test.skip(
		browserName === "webkit",
		"WebKit ignores focus() on elements in a cross-origin iframe until the visitor has used it",
	);
	await page.goto(consumerOrigin);
	await defineWidget(page, hostOrigin);
	// The condition itself: the visitor is in a field of the page.
	await page.locator("#search").click();
	await expect(page.locator("#search")).toBeFocused();

	expect(await renderWidget(page)).toBe("rendered");
	const widget = await widgetDocument(page, hostOrigin);
	await expect.poll(() => widget.evaluate(() => "asked" in window)).toBe(true);
	await page.keyboard.type("typed");

	await expect(widget.locator("#field")).toHaveValue("typed");
	await expect(page.locator("#search")).toHaveValue("");
});
