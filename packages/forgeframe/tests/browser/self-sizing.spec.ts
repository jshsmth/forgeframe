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
let steppedOrigin: string;
let lateOrigin: string;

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
	lateOrigin = await serve(`<!doctype html>
		<body><script type="module">
		import {initHost} from "/library.js";
		await initHost({props:{}, consumerOrigins:"*", autoResize: true}).ready;
		addEventListener("message", ({data}) => {
			if (data !== "load content") return;
			setTimeout(() => {
				const text = document.createElement("p");
				text.textContent = "words that wrap ".repeat(15);
				document.body.append(text);
			}, 300);
		});
		</script>`);
	steppedOrigin = await serve(`<!doctype html>
		<body><div id="box"></div><script type="module">
		import {initHost, prop} from "/library.js";
		const host = initHost({
			props: {onPaused: prop.function.unchecked()}, consumerOrigins:"*", autoResize: true,
		});
		const props = await host.ready;
		// Grows as soon as each growth is applied, until one is not: autoResize
		// then waits for the height to settle before it reports it.
		// Calls onPaused before anything else can happen, with the iframe's
		// height then. A page that was too slow, and has reported since, answers
		// false, and the content grows on until autoResize pauses again.
		window.growUntilPaused = async (onPaused = props.onPaused) => {
			const box = document.querySelector("#box");
			const waitForHeight = async (isReached, limit) => {
				const start = performance.now();
				while (!isReached() && performance.now() - start < limit)
					await new Promise((resolve) => setTimeout(resolve, 4));
				return isReached();
			};
			await waitForHeight(
				() => innerWidth > 0 && innerHeight === document.documentElement.offsetHeight,
				Infinity,
			);
			for (let height = 100; ; height += 30) {
				const before = innerHeight;
				box.style.height = height + "px";
				if (!(await waitForHeight(() => innerHeight !== before, 100))) {
					if ((await onPaused(before)) !== false) return before;
				}
			}
		};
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

/** The library waits this long before it reports a height it paused at. */
const SETTLE_MS = 250;

for (const site of ["the same site", "another site"]) {
	for (const interruption of ["hides the widget", "empties the page"]) {
		test(`autoResize on ${site} keeps the height when the page ${interruption} during a pause`, async ({
			page,
			browserName,
		}) => {
			const origin =
				site === "another site"
					? steppedOrigin.replace("127.0.0.1", "localhost")
					: steppedOrigin;
			await page.goto(consumerOrigin);
			await page.evaluate(
				async ({ url, hides }) => {
					const libraryUrl = "/library.js";
					const { create, prop } = await import(libraryUrl);
					const mount = document.querySelector<HTMLElement>("#mount");
					await create({
						tag: "browser-self-sizing",
						url,
						dimensions: { width: "100%", height: 50 },
						props: { onPaused: prop.function.unchecked() },
					})({
						// Runs before the settled height is due, as a visitor's click can.
						onPaused: (reported: number) => {
							const iframe = document.querySelector("iframe");
							if (iframe?.offsetHeight !== reported) return false;
							document.body.dataset.pausedAt = String(iframe.offsetHeight);
							if (hides && mount) mount.style.display = "none";
							return true;
						},
					}).render("#mount");
				},
				{ url: origin, hides: interruption === "hides the widget" },
			);
			const host = await hostFrame(page, origin);
			const { reported, content } = await host.evaluate(async (empties) => {
				const { growUntilPaused } = window as unknown as {
					growUntilPaused(): Promise<number>;
				};
				const reported = await growUntilPaused();
				const box = document.querySelector<HTMLElement>("#box");
				const content = Number.parseInt(box?.style.height ?? "", 10) + 16;
				if (empties) {
					document.body.style.margin = "0";
					if (box) box.style.display = "none";
				}
				return { reported, content };
			}, interruption === "empties the page");
			await page.waitForTimeout(SETTLE_MS * 2);

			// The condition itself: autoResize had paused before the interruption,
			// with a height it had not reported.
			const pausedAt = Number(
				await page.locator("body").getAttribute("data-paused-at"),
			);
			expect(pausedAt).toBe(reported);
			expect(content).toBeGreaterThan(pausedAt);
			// WebKit keeps the layout of a hidden iframe, so it reports the content.
			const keepsLayout =
				browserName === "webkit" && interruption === "hides the widget";
			expect(
				await host.evaluate(
					() =>
						window.innerWidth > 0 && document.documentElement.offsetHeight > 0,
				),
			).toBe(keepsLayout);
			expect(
				await page.locator("iframe").evaluate((iframe) => iframe.style.height),
			).toBe(`${keepsLayout ? content : pausedAt}px`);

			await page
				.locator("#mount")
				.evaluate((mount) => mount.style.removeProperty("display"));
			await host.evaluate(() => {
				document.body.style.removeProperty("margin");
				document
					.querySelector<HTMLElement>("#box")
					?.style.removeProperty("display");
			});
			await expect.poll(() => iframeHeight(page)).toBe(content);
		});
	}
}

test("autoResize keeps following content that grows once as the iframe does", async ({
	page,
}) => {
	const warnings: string[] = [];
	page.on("console", (message) => {
		if (message.text().includes("autoResize")) warnings.push(message.text());
	});
	await page.goto(consumerOrigin);
	await page.evaluate(async (url) => {
		const libraryUrl = "/library.js";
		const { create, prop } = await import(libraryUrl);
		await create({
			tag: "browser-self-sizing",
			url,
			dimensions: { width: "100%", height: 50 },
			props: { onPaused: prop.function.unchecked() },
		})({ onPaused: () => undefined }).render("#mount");
	}, steppedOrigin);
	const host = await hostFrame(page, steppedOrigin);
	// autoResize has paused, and tests with its next report whether the content
	// follows the iframe. New content arrives in the frame that applies it.
	const grownAt = await host.evaluate(async () => {
		const box = document.querySelector<HTMLElement>("#box");
		const { growUntilPaused } = window as unknown as {
			growUntilPaused(onPaused: () => void): Promise<number>;
		};
		let resized = Promise.resolve();
		await growUntilPaused(() => {
			resized = new Promise((resolve) => {
				window.addEventListener("resize", () => resolve(), { once: true });
			});
		});
		await resized;
		if (box) box.style.height = "400px";
		return window.innerHeight;
	});
	expect(grownAt).toBeLessThan(400);
	await expect.poll(() => iframeHeight(page)).toBe(416);

	await host.evaluate(() => {
		const box = document.querySelector<HTMLElement>("#box");
		if (box) box.style.height = "700px";
	});
	await expect.poll(() => iframeHeight(page)).toBe(716);
	expect(warnings).toEqual([]);
});

test("autoResize follows content that arrives late in widgets that start empty", async ({
	page,
}) => {
	// Tall enough for every widget: browsers draw no frames in an iframe off screen.
	await page.setViewportSize({ width: 800, height: 2000 });
	await page.goto(consumerOrigin);
	// WebKit may draw no more frames in such an iframe, which had shrunk to the
	// page's margin. That happens above all when the page has several.
	const heights = await page.evaluate(async (url) => {
		const libraryUrl = "/library.js";
		const { create } = await import(libraryUrl);
		const Widget = create({
			tag: "browser-late-content",
			url,
			dimensions: { width: 300, height: 50 },
			props: {},
		});
		await Promise.all(
			Array.from({ length: 8 }, () => Widget().render("#mount")),
		);
		const iframes = [...document.querySelectorAll("iframe")];
		const isSmall = (iframe: HTMLIFrameElement) => iframe.offsetHeight < 20;
		const waitUntil = async (isReached: () => boolean) => {
			const start = performance.now();
			while (!isReached() && performance.now() - start < 5_000)
				await new Promise((resolve) => setTimeout(resolve, 20));
			return isReached();
		};
		// On a busy machine, content with a delay of its own could arrive first.
		const shrunk = await waitUntil(() => iframes.every(isSmall));
		for (const iframe of iframes)
			iframe.contentWindow?.postMessage("load content", "*");
		await waitUntil(() => !iframes.some(isSmall));
		return { shrunk, final: iframes.map((iframe) => iframe.offsetHeight) };
	}, lateOrigin);
	// The condition itself: the widgets were empty, and so small, at first.
	expect(heights.shrunk).toBe(true);
	expect(Math.min(...heights.final)).toBeGreaterThan(100);
});
