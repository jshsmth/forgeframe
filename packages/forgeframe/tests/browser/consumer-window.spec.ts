import { expect, type Page, test } from "@playwright/test";
import type { ComponentInstance } from "@/types";
import { closeServers } from "./servers";
import { startWidgetServers } from "./widget-fixture";

/**
 * Messages that a widget sends straight to the page through
 * `host.getConsumerWindow()`, with the page and the widget on separate sites.
 */

interface Direct {
	text: unknown;
	origin: string;
	fromWidget: boolean;
}

declare const window: Window &
	typeof globalThis & {
		instance: ComponentInstance;
		popup: Window | null;
		direct: Direct[];
	};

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
					const early = host.getConsumerWindow();
					await host.ready;
					const page = host.getConsumerWindow();
					page.postMessage({text: "early " + early}, host.consumerOrigin);
					page.postMessage({text: "wrong origin"}, location.origin);
					page.postMessage({text: "same " + (page === (opener ?? parent))}, host.consumerOrigin);
					await host.show(); // answered after INIT
					host.destroy();
					page.postMessage({text: "destroyed " + host.getConsumerWindow()}, host.consumerOrigin);
				</script>`),
		},
	));
});

test.afterAll(closeServers);

async function render(page: Page, context: "iframe" | "popup"): Promise<void> {
	await page.goto(consumerOrigin);
	await page.evaluate(
		async ({ url, context }) => {
			const libraryUrl = "/library.js";
			const { create } = await import(libraryUrl);
			const open = window.open.bind(window);
			window.open = (...args) => {
				window.popup = open(...args);
				return window.popup;
			};
			window.direct = [];
			addEventListener("message", ({ data, origin, source }) => {
				if (typeof data?.text !== "string") return;
				const widget =
					window.popup ?? document.querySelector("iframe")?.contentWindow;
				window.direct.push({
					text: data.text,
					origin,
					fromWidget: source === widget,
				});
			});
			window.instance = create({
				tag: "browser-consumer-window",
				url,
				context,
				props: {},
			})();
			await window.instance.render("#mount");
		},
		{ url: `${hostOrigin}/host`, context },
	);
}

/** What each page of the widget sends; the message for another origin is dropped. */
const fromOnePage = () =>
	["early null", "same true", "destroyed null"].map((text) => ({
		text,
		origin: hostOrigin,
		fromWidget: true,
	}));

const received = (page: Page) => page.evaluate(() => window.direct);

for (const context of ["iframe", "popup"] as const) {
	test(`a widget in the ${context} reaches the verified page directly, also after a reload`, async ({
		page,
	}) => {
		await render(page, context);
		await expect.poll(() => received(page)).toEqual(fromOnePage());

		await page.evaluate((url) => {
			if (window.popup) window.popup.location.replace(`${url}?again`);
			else
				document.querySelector("iframe")?.setAttribute("src", `${url}?again`);
		}, `${hostOrigin}/host`);
		await expect
			.poll(() => received(page))
			.toEqual([...fromOnePage(), ...fromOnePage()]);
		await page.evaluate(() => window.instance.close());
	});
}
