import { expect, test } from "@playwright/test";
import { closeServers } from "./servers";
import { startWidgetServers } from "./widget-fixture";

/**
 * What is on screen when a render emits `prerender` and `prerendered`, in an
 * iframe and in a popup: the loading content appears between the two, and the
 * host page is requested after them.
 */

let consumerOrigin: string;
let hostOrigin: string;

test.beforeAll(async () => {
	({ consumerOrigin, hostOrigin } = await startWidgetServers(
		'<!doctype html><div id="mount"></div>',
		{
			"/host": (_req, res) => {
				res.end(`<!doctype html><script type="module">
					import {initHost} from "/library.js";
					await initHost({props:{}, consumerOrigins:"*"}).ready;
				</script>`);
			},
		},
	));
});

test.afterAll(closeServers);

for (const context of ["iframe", "popup"] as const) {
	test(`loading content in the ${context} appears between its two loading events`, async ({
		page,
	}) => {
		await page.goto(consumerOrigin);
		const report = await page.evaluate(
			async ({ url, context }) => {
				const libraryUrl = "/library.js";
				const { create } = await import(libraryUrl);
				let popup: Window | null = null;
				const open = window.open.bind(window);
				window.open = (...args) => {
					popup = open(...args);
					return popup;
				};
				const template = ({ doc }: { doc: Document }) => {
					const loading = doc.createElement("p");
					loading.id = "loading";
					loading.textContent = "Connecting";
					return loading;
				};
				const instance = create({
					tag: "browser-loading-events",
					url,
					context,
					props: {},
					prerenderTemplate: template,
					popupPrerenderTemplate: template,
				})();
				const events: string[] = [];
				const drawn: Record<string, boolean> = {};
				for (const name of [
					"render",
					"prerender",
					"prerendered",
					"rendered",
					"close",
					"closed",
				])
					instance.event.on(name, () => {
						events.push(name);
						if (!name.startsWith("prerender")) return;
						const doc = context === "popup" ? popup?.document : document;
						const loading = doc?.querySelector("#loading");
						drawn[name] = (loading?.getBoundingClientRect().height ?? 0) > 0;
					});
				await instance.render("#mount");
				await instance.close();
				return { events, drawn };
			},
			{ url: `${hostOrigin}/host`, context },
		);

		expect(report).toEqual({
			events: [
				"render",
				"prerender",
				"prerendered",
				"rendered",
				"close",
				"closed",
			],
			drawn: { prerender: false, prerendered: true },
		});
	});

	test(`closing the ${context} on prerendered leaves nothing behind`, async ({
		page,
		browserName,
	}) => {
		await page.goto(consumerOrigin);
		let requested = false;
		await page.context().route(`${hostOrigin}/host`, (route) => {
			requested = true;
			return route.continue();
		});
		const report = await page.evaluate(
			async ({ url, context }) => {
				const libraryUrl = "/library.js";
				const { create } = await import(libraryUrl);
				const instance = create({
					tag: "browser-loading-close",
					url,
					context,
					props: {},
				})();
				instance.event.on("prerendered", () => void instance.close());
				const outcome = await instance.render("#mount").then(
					() => "rendered",
					(error: { code: string }) => error.code,
				);
				return {
					outcome,
					left: document.querySelector("#mount")?.childElementCount,
				};
			},
			{ url: `${hostOrigin}/host`, context },
		);

		expect(report).toEqual({ outcome: "CANCELLED", left: 0 });
		await expect.poll(() => page.context().pages().length).toBe(1);
		// WebKit opens a popup at its page, so that request has already gone.
		if (context === "iframe" || browserName !== "webkit")
			expect(requested).toBe(false);
	});
}
