import { expect, test } from "@playwright/test";
import { closeServers } from "./servers";
import {
	defineWidget,
	expectNothingLeft,
	HOST_SCRIPT,
	hostPage,
	renderWidget,
	startWidgetServers,
	type WidgetPage,
	widgetDocument,
} from "./widget-fixture";

/**
 * A popup that reports its result and closes itself in the same moment, as many
 * sign-in and payment pages do, while the page that opened it is busy.
 */

declare const window: Window &
	typeof globalThis & {
		widget: WidgetPage;
		finish(): void;
		/** Whether the popup had closed when each callback's message arrived. */
		closedOnArrival: boolean[];
	};

const ROUNDS = 4;
/** How long the page's own work keeps it from noticing anything. */
const BUSY_MS = 1000;

let consumerOrigin: string;
let hostOrigin: string;

test.beforeAll(async () => {
	({ consumerOrigin, hostOrigin } = await startWidgetServers(
		'<!doctype html><div id="mount"></div>',
		{
			"/": (_req, res) => {
				res.end(
					hostPage(`<script type="module">${HOST_SCRIPT}
						window.finish = () => {
							props.onSave("paid");
							window.close();
						};
					</script>`),
				);
			},
		},
	));
});

test.afterAll(closeServers);

test("a busy page gets the last callback of a popup that closes itself at once", async ({
	page,
}) => {
	await page.goto(consumerOrigin);
	await page.evaluate(() => {
		window.closedOnArrival = [];
		let popup: Window | null = null;
		const open = window.open.bind(window);
		window.open = (...args) => {
			popup = open(...args);
			return popup;
		};
		window.addEventListener("message", ({ data }) => {
			if (popup && String(data).includes('"paid"'))
				window.closedOnArrival.push(popup.closed);
		});
	});
	await defineWidget(page, hostOrigin, { context: "popup" });

	for (let round = 0; round < ROUNDS; round++) {
		await page.evaluate(async () => {
			const { widget } = window;
			await widget.instance.close();
			widget.instance = widget.createInstance();
			widget.events.length = widget.saved.length = 0;
		});
		expect(await renderWidget(page)).toBe("rendered");
		const popup = await widgetDocument(page, hostOrigin);
		await expect
			.poll(() => popup.evaluate(() => typeof window.finish))
			.toBe("function");
		await page.evaluate((busyMs) => {
			setTimeout(() => {
				const start = performance.now();
				while (performance.now() - start < busyMs);
			});
		}, BUSY_MS);
		// The popup can be gone before it answers.
		await popup.evaluate(() => window.finish()).catch(() => undefined);

		await expect
			.poll(() => page.evaluate(() => window.widget.events))
			.toEqual(["render", "rendered", "close", "closed"]);
		expect(await page.evaluate(() => window.widget.saved)).toEqual(["paid"]);
		await expectNothingLeft(page);
	}
	// The condition itself: the page was too busy to read the message in time.
	expect(await page.evaluate(() => window.closedOnArrival)).toContain(true);
});
