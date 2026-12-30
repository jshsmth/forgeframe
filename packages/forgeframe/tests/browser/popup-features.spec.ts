import { expect, type Page, test } from "@playwright/test";
import { closeServers } from "./servers";
import { startWidgetServers } from "./widget-fixture";

/**
 * Where a popup opens. The popup reports its own position, because another
 * origin's page cannot read it.
 */

let consumerOrigin: string;
let hostOrigin: string;

test.beforeAll(async () => {
	({ consumerOrigin, hostOrigin } = await startWidgetServers(
		'<!doctype html><div id="mount"></div>',
		{
			"/host": (_req, res) =>
				res.end(`<!doctype html><script type="module">
					import {initHost} from "/library.js";
					const host = initHost({props:{}, consumerOrigins:"*"});
					await host.ready;
					await host.export({left: screenX, top: screenY, width: innerWidth, height: innerHeight});
				</script>`),
		},
	));
});

test.afterAll(closeServers);

interface Placement {
	left: number;
	top: number;
	width: number;
	height: number;
}

type Features = { left?: number; top?: number } | undefined;

/** Opens the popup, and returns where it is and where the page's window is. */
async function openPopup(
	page: Page,
	popupFeatures: Features,
	fromFunction = false,
): Promise<{ popup: Placement; page: Placement; features: string }> {
	await page.goto(consumerOrigin);
	return page.evaluate(
		async ({ url, popupFeatures, fromFunction }) => {
			const libraryUrl = "/library.js";
			const { create } = await import(libraryUrl);
			const open = window.open.bind(window);
			let features = "";
			window.open = (url, name, requested) => {
				features = requested ?? "";
				return open(url, name, requested);
			};
			const instance = create({
				tag: "browser-popup-features",
				url,
				context: "popup",
				props: {},
				dimensions: { width: 300, height: 200 },
				popupFeatures: fromFunction ? () => popupFeatures : popupFeatures,
			})();
			const exported = new Promise<Placement>((resolve) =>
				instance.event.once("exports", resolve),
			);
			await instance.render("#mount");
			const popup = { ...(await exported) };
			await instance.close();
			return {
				popup,
				features,
				page: {
					left: screenX,
					top: screenY,
					width: outerWidth,
					height: outerHeight,
				},
			};
		},
		{ url: `${hostOrigin}/host`, popupFeatures, fromFunction },
	);
}

test("a popup opens where popupFeatures puts it, at the size of its dimensions", async ({
	page,
	browserName,
}) => {
	const placed = await openPopup(page, { left: 120, top: 90 });
	const byFunction = await openPopup(page, { left: 160, top: 70 }, true);

	for (const { popup } of [placed, byFunction])
		expect(popup).toMatchObject({ width: 300, height: 200 });
	expect(placed.features).toContain(",left=120,top=90,");
	expect(byFunction.features).toContain(",left=160,top=70,");
	// WebKit on Linux leaves the position to a window manager, and there is none.
	if (browserName === "webkit") return;
	expect(placed.popup).toMatchObject({ left: 120, top: 90 });
	expect(byFunction.popup).toMatchObject({ left: 160, top: 70 });
});

test("a side without a position stays centered over the page's window", async ({
	page,
	browserName,
}) => {
	const {
		popup,
		page: opener,
		features,
	} = await openPopup(page, { left: 100 });
	const top = Math.floor(opener.top + (opener.height - 200) / 2);
	expect(features).toContain(`,left=100,top=${top},`);
	if (browserName !== "webkit") expect(popup).toMatchObject({ left: 100, top });
});
