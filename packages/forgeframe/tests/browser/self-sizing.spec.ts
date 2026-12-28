import { createServer } from "node:http";
import { expect, type Page, test } from "@playwright/test";
import { hostFrame } from "./host-frame";
import { buildLibrary } from "./library-build";
import { closeServers, listen } from "./servers";

/**
 * A host that sizes its iframe to its content, with `autoResize` or with the
 * guide's pattern for custom measurements. An eager
 * iframe has no layout until it is revealed, so a height measured just after
 * `ready` is wrong. Text that wraps shows that the final width was used.
 */

type Sizing = "autoResize" | "the guide's observer";

let consumerOrigin: string;
let hostOrigins: Record<Sizing, string>;
let viewportSizedOrigin: string;

test.beforeAll(async () => {
	const library = await buildLibrary();
	const serve = (html: string) =>
		listen(
			createServer((req, res) => {
				const script = library.get(req.url ?? "/");
				res.setHeader("Content-Type", script ? "text/javascript" : "text/html");
				res.end(script ?? html);
			}),
		);
	consumerOrigin = await serve(
		'<!doctype html><input id="name"><div id="mount" style="width: 400px"></div>',
	);
	const hostPage = (
		autoResize: boolean,
	) => `<!doctype html><body><script type="module">
		import {initHost} from "/library.js";
		const host = initHost({props:{}, consumerOrigins:"*", ${autoResize ? "autoResize: true" : ""}});
		await host.ready;
		const text = document.createElement("p");
		text.textContent = "words that wrap ".repeat(40);
		document.body.append(text);
		${
			autoResize
				? ""
				: `new ResizeObserver(() => {
			if (window.innerWidth === 0) return;
			host.resize({ height: document.documentElement.offsetHeight }).catch(() => {});
		}).observe(document.documentElement);`
		}
		</script>`;
	hostOrigins = {
		"the guide's observer": await serve(hostPage(false)),
		autoResize: await serve(hostPage(true)),
	};
	viewportSizedOrigin = await serve(`<!doctype html>
		<body><div style="min-height: 100vh">app</div><script type="module">
		import {initHost} from "/library.js";
		await initHost({props:{}, consumerOrigins:"*", autoResize: true}).ready;
		</script>`);
});

test.afterAll(closeServers);

for (const [site, sizing] of [
	["the same site", "autoResize"],
	["another site", "autoResize"],
	["another site", "the guide's observer"],
] as const) {
	for (const loading of ["default", "custom"] as const) {
		test(`a host on ${site} sizes its iframe with ${sizing} after ${loading} loading content`, async ({
			page,
		}) => {
			const hostOrigin = hostOrigins[sizing];
			const origin =
				site === "another site"
					? hostOrigin.replace("127.0.0.1", "localhost")
					: hostOrigin;
			await page.goto(consumerOrigin);
			await page.locator("#name").focus();
			await page.evaluate(
				async ({ origin, loading }) => {
					const libraryUrl = "/library.js";
					const { create } = await import(libraryUrl);
					await create({
						tag: "browser-self-sizing",
						url: origin,
						initTimeout: 10_000,
						dimensions: { width: "100%", height: 50 },
						...(loading === "custom"
							? {
									prerenderTemplate: ({ doc }: { doc: Document }) =>
										doc.createElement("p"),
								}
							: {}),
						props: {},
					})().render("#mount");
				},
				{ origin, loading },
			);
			const host = await hostFrame(page, origin);
			const iframeHeight = () =>
				page
					.locator("iframe")
					.evaluate((iframe) => iframe.getBoundingClientRect().height);
			const contentHeight = () =>
				host.evaluate(() => document.documentElement.offsetHeight);
			const difference = async () =>
				(await iframeHeight()) - (await contentHeight());

			await expect.poll(difference).toBe(0);
			expect(await host.evaluate(() => window.innerWidth)).toBe(400);
			const first = await iframeHeight();
			expect(first).toBeGreaterThan(100);

			await host.evaluate(() => {
				document.body.append("more ".repeat(400));
			});
			await expect.poll(iframeHeight).toBeGreaterThan(first);
			await expect.poll(difference).toBe(0);

			await host.evaluate(() => document.body.lastChild?.remove());
			await expect.poll(iframeHeight).toBe(first);
			expect(await page.evaluate(() => document.activeElement?.id)).toBe(
				"name",
			);
		});
	}
}

/** Renders a host page into the mount and returns its frame. */
async function renderHost(page: Page, url: string) {
	await page.goto(consumerOrigin);
	await page.evaluate(async (url) => {
		const libraryUrl = "/library.js";
		const { create } = await import(libraryUrl);
		await create({
			tag: "browser-self-sizing",
			url,
			dimensions: { width: "100%", height: 50 },
			props: {},
		})().render("#mount");
	}, url);
	return hostFrame(page, url);
}

const iframeHeight = (page: Page) =>
	page
		.locator("iframe")
		.evaluate((iframe) => iframe.getBoundingClientRect().height);

test("autoResize stops when the content's height follows the iframe", async ({
	page,
}) => {
	const warned = page.waitForEvent("console", (message) =>
		message.text().includes("autoResize"),
	);
	await renderHost(page, viewportSizedOrigin);
	expect((await warned).type()).toBe("warning");
	const settled = await iframeHeight(page);
	expect(settled).toBeLessThan(200);
	await page.waitForTimeout(500);
	expect(await iframeHeight(page)).toBe(settled);
});

test("autoResize follows content that grows in every frame", async ({
	page,
}) => {
	const host = await renderHost(page, hostOrigins.autoResize);
	const contentHeight = await host.evaluate(async () => {
		const box = document.createElement("div");
		document.body.append(box);
		for (let height = 0; height <= 600; height += 10) {
			box.style.height = `${height}px`;
			await new Promise(requestAnimationFrame);
		}
		return document.documentElement.offsetHeight;
	});
	await expect.poll(() => iframeHeight(page)).toBe(contentHeight);
});
