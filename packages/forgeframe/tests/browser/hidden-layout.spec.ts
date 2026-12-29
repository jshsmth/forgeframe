import { expect, type Page, test } from "@playwright/test";
import { closeServers } from "./servers";
import {
	defineWidget,
	expectNothingLeft,
	expectUsable,
	HOST_SCRIPT,
	hostPage,
	renderWidget,
	startWidgetServers,
	type WidgetPage,
	widgetDocument,
} from "./widget-fixture";

/**
 * Widgets in parts of a page that are hidden, scrolled away or nested: tabs,
 * accordions, dialogs, scrolling areas and shadow roots, and widgets that are
 * hidden, copied or shown full screen. Every widget uses `autoResize`, whose
 * height must be right once the visitor sees it.
 */

declare const window: Window & typeof globalThis & { widget: WidgetPage };

const WIDTH = 320;
const INIT_TIMEOUT_MS = 1000;

let consumerOrigin: string;
let hostOrigin: string;
const heldAnswers: (() => void)[] = [];

test.beforeAll(async () => {
	({ consumerOrigin, hostOrigin } = await startWidgetServers(
		`<!doctype html><style>
			.panel[hidden] { display: none }
			#scroller { height: 200px; width: 400px; overflow: auto }
			#carousel { display: flex; width: 400px; overflow-x: auto;
				scroll-snap-type: x mandatory }
			#carousel > * { flex: 0 0 100%; scroll-snap-align: start }
			.tall { height: 3000px }
		</style><div id="place"></div>`,
		{
			"/held": (_req, res) => {
				heldAnswers.push(() => res.end(hostPage()));
			},
			"/controls": (_req, res) => {
				res.end(
					hostPage(`<button id="full">Full screen</button>
						<script type="module">${HOST_SCRIPT}
						window.host = host;
						document.querySelector("#full").addEventListener("click", () =>
							document.fullscreenElement
								? document.exitFullscreen()
								: document.documentElement.requestFullscreen());
						</script>`),
				);
			},
		},
	));
});

test.beforeEach(() => {
	heldAnswers.length = 0;
});

test.afterAll(closeServers);

/** Each place, the markup around the mount, and how the visitor reveals it. */
const HIDING_PLACES = {
	"a tab panel": {
		html: '<div class="panel" hidden><div id="mount"></div></div>',
		reveal: "document.querySelector('.panel').hidden = false",
		hide: "document.querySelector('.panel').hidden = true",
	},
	"a closed <details>": {
		html: '<details><summary>More</summary><div id="mount"></div></details>',
		reveal: "document.querySelector('details').open = true",
		hide: "document.querySelector('details').open = false",
	},
	"a closed <dialog>": {
		html: '<dialog><div id="mount"></div></dialog>',
		reveal: "document.querySelector('dialog').showModal()",
		hide: "document.querySelector('dialog').close()",
	},
} as const;

async function openPage(page: Page, html: string): Promise<void> {
	await page.goto(consumerOrigin);
	await page.locator("#place").evaluate((place, html) => {
		place.innerHTML = html;
	}, html);
}

/** The iframe's height minus its content's. */
async function heightError(page: Page): Promise<number> {
	const widget = await widgetDocument(page, hostOrigin);
	const content = await widget.evaluate(
		() => document.documentElement.offsetHeight,
	);
	const iframe = await (await widget.frameElement()).boundingBox();
	return (iframe?.height ?? 0) - content;
}

const setContentHeight = async (page: Page, height: number) => {
	const widget = await widgetDocument(page, hostOrigin);
	await widget.locator("#content").evaluate((content, height) => {
		content.style.height = `${height}px`;
	}, height);
};

/** Checks a revealed widget: visible, usable, and as tall as its content. */
async function expectFits(page: Page, label: string, contentHeight: number) {
	await expectUsable(page, hostOrigin, label);
	await expect.poll(() => heightError(page)).toBe(0);
	const widget = await widgetDocument(page, hostOrigin);
	const box = await (await widget.frameElement()).boundingBox();
	expect(box?.width).toBe(WIDTH);
	expect(box?.height).toBeGreaterThan(contentHeight);
}

const isRendered = (page: Page) =>
	page.evaluate(() => window.widget.events.includes("rendered"));

for (const [place, { html, reveal, hide }] of Object.entries(HIDING_PLACES)) {
	test(`an eager widget rendered in ${place} is right each time it is shown`, async ({
		page,
	}) => {
		await openPage(page, html);
		await defineWidget(page, hostOrigin, {
			path: "/?autoResize",
			dimensions: { width: WIDTH, height: 50 },
		});
		expect(await renderWidget(page)).toBe("rendered");
		// The condition itself: the widget rendered without being visible.
		await expect(page.locator("iframe")).toBeHidden();
		await setContentHeight(page, 300);
		await page.evaluate(() =>
			window.widget.instance.updateProps({ label: "changed while hidden" }),
		);

		await page.evaluate(reveal);
		await expectFits(page, "changed while hidden", 300);

		for (const height of [500, 200]) {
			await page.evaluate(hide);
			await expect(page.locator("iframe")).toBeHidden();
			await setContentHeight(page, height);
			await page.evaluate(reveal);
			await expect.poll(() => heightError(page)).toBe(0);
		}
		await expectFits(page, "changed while hidden", 200);
		expect(await page.evaluate(() => window.widget.events)).toEqual([
			"render",
			"rendered",
		]);
	});

	test(`a lazy widget in ${place} waits past initTimeout, then renders when shown`, async ({
		page,
	}) => {
		await openPage(page, html);
		await defineWidget(page, hostOrigin, {
			path: "/?autoResize",
			loading: "lazy",
			initTimeout: INIT_TIMEOUT_MS,
			dimensions: { width: WIDTH, height: 50 },
		});
		const outcome = renderWidget(page);
		const update = page.evaluate(() =>
			window.widget.instance.updateProps({ label: "changed while hidden" }),
		);
		await page.waitForTimeout(INIT_TIMEOUT_MS * 1.5);
		await expect(page.locator("iframe")).toBeHidden();
		expect(await page.evaluate(() => window.widget.events)).toEqual(["render"]);

		await page.evaluate(reveal);
		expect(await outcome).toBe("rendered");
		await update;
		await setContentHeight(page, 300);
		await expectFits(page, "changed while hidden", 300);
	});
}

test("a widget in a dialog closed while it loads finishes, and is right when reopened", async ({
	page,
}) => {
	const { html, reveal, hide } = HIDING_PLACES["a closed <dialog>"];
	await openPage(page, html);
	await page.evaluate(reveal);
	await defineWidget(page, hostOrigin, {
		path: "/held?autoResize",
		dimensions: { width: WIDTH, height: 50 },
	});
	const outcome = renderWidget(page);
	await expect.poll(() => heldAnswers.length).toBe(1);
	expect(await isRendered(page)).toBe(false);
	await page.evaluate(hide);
	heldAnswers.shift()?.();

	expect(await outcome).toBe("rendered");
	await expect(page.locator("iframe")).toBeHidden();
	await setContentHeight(page, 300);
	await page.evaluate(reveal);
	await expectFits(page, "first", 300);
});

test("a dialog that closes its widget while it loads can open a new one", async ({
	page,
}) => {
	const { html, reveal, hide } = HIDING_PLACES["a closed <dialog>"];
	await openPage(page, html);
	await page.evaluate(reveal);
	await defineWidget(page, hostOrigin, {
		path: "/held?autoResize",
		dimensions: { width: WIDTH, height: 50 },
	});
	const outcome = renderWidget(page);
	await expect.poll(() => heldAnswers.length).toBe(1);
	await page.evaluate(hide);
	await page.evaluate(() => window.widget.instance.close());
	expect(await outcome).toBe("CANCELLED");
	await expectNothingLeft(page);

	await page.evaluate(() => {
		window.widget.instance = window.widget.createInstance();
	});
	await page.evaluate(reveal);
	const second = renderWidget(page);
	await expect.poll(() => heldAnswers.length).toBe(2);
	for (const answer of heldAnswers.splice(0)) answer();
	expect(await second).toBe("rendered");
	await setContentHeight(page, 300);
	await expectFits(page, "first", 300);
});

for (const loading of ["eager", "lazy"] as const) {
	for (const { place, html, reveal } of [
		{
			place: "below the fold of a scrolling area",
			html: '<div id="scroller"><div class="tall"></div><div id="mount"></div></div>',
			reveal: "document.querySelector('#scroller').scrollTop = 1e6",
		},
		{
			place: "on the third slide of a carousel",
			html: '<div id="carousel"><p>1</p><p>2</p><div id="mount"></div></div>',
			reveal: "document.querySelector('#carousel').scrollLeft = 1e6",
		},
		{
			place: "in a content-visibility: auto section",
			html: `<div class="tall"></div>
				<section style="content-visibility: auto"><div id="mount"></div></section>`,
			reveal: "document.querySelector('#mount').scrollIntoView()",
		},
	]) {
		test(`${loading === "eager" ? "an" : "a"} ${loading} widget ${place} fits its content once scrolled to`, async ({
			page,
		}) => {
			await openPage(page, html);
			await defineWidget(page, hostOrigin, {
				path: "/?autoResize",
				loading,
				dimensions: { width: WIDTH, height: 50 },
			});
			const outcome = renderWidget(page);
			// A lazy widget may load early, when the browser is ready for it.
			if (loading === "eager") {
				expect(await outcome).toBe("rendered");
				await setContentHeight(page, 150);
			}
			await expect(page.locator("#mount")).not.toBeInViewport();

			await page.evaluate(reveal);
			expect(await outcome).toBe("rendered");
			await setContentHeight(page, 160);
			await page.evaluate(reveal);
			await expectFits(page, "first", 160);
		});
	}
}

for (const mode of ["open", "closed"] as const) {
	test(`a widget in ${mode === "open" ? "an open" : "a closed"} shadow root fits its content and leaves nothing behind`, async ({
		page,
	}) => {
		await openPage(page, '<div id="card"></div>');
		await defineWidget(page, hostOrigin, {
			path: "/?autoResize",
			dimensions: { width: WIDTH, height: 50 },
		});
		const outcome = await page.evaluate((mode) => {
			const root = document.querySelector("#card")?.attachShadow({ mode });
			const mount = document.createElement("div");
			root?.append(mount);
			Object.assign(window, { shadowMount: mount });
			return window.widget.instance.render(mount).then(() => "rendered");
		}, mode);
		expect(outcome).toBe("rendered");
		await setContentHeight(page, 300);
		await expect.poll(() => heightError(page)).toBe(0);
		const widget = await widgetDocument(page, hostOrigin);
		await widget.locator("#field").fill("in the shadow");
		await widget.locator("#save").click();
		await expect
			.poll(() => page.evaluate(() => window.widget.saved))
			.toEqual(["in the shadow"]);

		await page.evaluate(() => window.widget.instance.close());
		expect(
			await page.evaluate(
				() =>
					(window as unknown as { shadowMount: Element }).shadowMount
						.childElementCount,
			),
		).toBe(0);
		await expectNothingLeft(page);
	});
}

for (const side of ["consumer", "host"] as const) {
	test(`a widget that the ${side} hides and shows fits what changed meanwhile`, async ({
		page,
	}) => {
		await openPage(page, '<div id="mount"></div>');
		await defineWidget(page, hostOrigin, {
			path: "/controls?autoResize",
			dimensions: { width: WIDTH, height: 50 },
		});
		expect(await renderWidget(page)).toBe("rendered");
		await setContentHeight(page, 100);
		await expectFits(page, "first", 100);
		const widget = await widgetDocument(page, hostOrigin);
		const control = (name: "hide" | "show") =>
			side === "consumer"
				? page.evaluate((name) => window.widget.instance[name](), name)
				: widget.evaluate(
						(name) =>
							(
								window as unknown as {
									host: Record<string, () => Promise<void>>;
								}
							).host[name]?.(),
						name,
					);

		for (const height of [400, 60]) {
			await control("hide");
			await expect(page.locator("iframe")).toBeHidden();
			await setContentHeight(page, height);
			await control("show");
			await expectFits(page, "first", height);
		}
	});
}

test("a widget the visitor shows full screen has its own height again after", async ({
	page,
}) => {
	await openPage(page, '<div id="mount"></div>');
	await defineWidget(page, hostOrigin, {
		path: "/controls?autoResize",
		dimensions: { width: WIDTH, height: 50 },
		allow: "fullscreen",
	});
	expect(await renderWidget(page)).toBe("rendered");
	await setContentHeight(page, 200);
	await expectFits(page, "first", 200);
	const widget = await widgetDocument(page, hostOrigin);
	const isFull = () =>
		page.evaluate(() => document.fullscreenElement?.tagName === "IFRAME");

	await widget.locator("#full").click();
	await expect.poll(isFull).toBe(true);
	// The condition itself: the widget fills the screen, not its own box.
	await expect
		.poll(() => widget.evaluate(() => innerWidth))
		.toBeGreaterThan(WIDTH);
	await setContentHeight(page, 260);

	await widget.locator("#full").click();
	await expect.poll(isFull).toBe(false);
	await expectFits(page, "first", 260);
});

for (const phase of ["while it loads", "after it rendered"] as const) {
	test(`a carousel that copies the widget's slide ${phase} leaves the widget working`, async ({
		page,
	}) => {
		// Routing turns the HTTP cache off. With it, a browser holds the copy's
		// request back until the original's has an answer.
		await page.route("**/held*", (route) => route.continue());
		await openPage(page, '<div id="mount"></div><div id="copies"></div>');
		await defineWidget(page, hostOrigin, {
			path: phase === "while it loads" ? "/held?autoResize" : "/?autoResize",
			dimensions: { width: WIDTH, height: 50 },
		});
		const outcome = renderWidget(page);
		if (phase === "while it loads")
			await expect.poll(() => heldAnswers.length).toBe(1);
		else expect(await outcome).toBe("rendered");

		// A copy has the original's name, so its page tries to join the instance.
		await page.evaluate(() => {
			const slide = document.querySelector("#mount");
			const copy = slide?.cloneNode(true) as HTMLElement;
			copy.removeAttribute("id");
			document.querySelector("#copies")?.append(copy);
		});
		const copy = page.locator("#copies iframe");
		await expect(copy).toHaveCount(1);
		if (phase === "while it loads") {
			await expect.poll(() => heldAnswers.length).toBe(2);
			// The copy's page answers first, and must not take the original's place.
			heldAnswers.pop()?.();
			await expect(copy.contentFrame().locator("#save")).toBeAttached();
			heldAnswers.pop()?.();
		} else {
			await expect(copy.contentFrame().locator("#save")).toBeAttached();
		}

		expect(await outcome).toBe("rendered");
		await page.evaluate(() =>
			window.widget.instance.updateProps({ label: "after the copy" }),
		);
		const original = page.locator("#mount iframe").contentFrame();
		await expect(original.locator("#label")).toHaveText("after the copy");
		await original.locator("#field").fill("from the original");
		await original.locator("#save").click();
		await expect
			.poll(() => page.evaluate(() => window.widget.saved))
			.toEqual(["from the original"]);
		await expect(copy.contentFrame().locator("#label")).toHaveText("");
		expect(await page.evaluate(() => window.widget.events)).toEqual([
			"render",
			"rendered",
		]);
	});
}
