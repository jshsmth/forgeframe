import {
	type BrowserContextOptions,
	chromium,
	expect,
	type Frame,
	firefox,
	type LaunchOptions,
	type Page,
	test,
} from "@playwright/test";
import type { ComponentInstance } from "@/types";
import { closeServers } from "./servers";
import { TEST_FONT } from "./test-font";
import { startWidgetServers, widgetDocument } from "./widget-fixture";

/**
 * A widget that sets the width of its iframe with `autoResize`, on another
 * site than the page. Each host page is made from the URL that asks for it.
 */

declare const window: Window &
	typeof globalThis & {
		instance: ComponentInstance;
		/** The sizes that `resize` events reported. */
		sizes: unknown[];
	};

/** The widget's content, which the browser makes a global by its ID. */
declare const card: HTMLElement;

type AutoResize =
	boolean | { height?: boolean; width?: boolean; element?: string };

const BOTH = { width: true, height: true };

let consumerOrigin: string;
let hostOrigin: string;
/** Answers the host page's requests for its font, once a test lets it. */
let sendFont: () => void;
let fontSent: Promise<void>;

test.beforeEach(() => {
	fontSent = new Promise((resolve) => {
		sendFont = resolve;
	});
});

test.beforeAll(async () => {
	({ consumerOrigin, hostOrigin } = await startWidgetServers(
		'<!doctype html><style>body{margin:0}</style><div id="mount"></div>',
		{
			"/host": (req, res) => {
				const query = new URL(req.url ?? "/", "http://host").searchParams;
				if (query.has("csp"))
					res.setHeader(
						"Content-Security-Policy",
						"script-src 'self' 'nonce-n' 'unsafe-eval'; style-src 'nonce-n'",
					);
				res.end(`<!doctype html>
					<style nonce="n">body{margin:0} ${query.get("css")}</style>
					<body>${query.get("body")}
					<script nonce="n" type="module">
						import {initHost} from "/library.js";
						initHost({props:{}, consumerOrigins:"*", autoResize: ${query.get("autoResize")}});
					</script>`);
			},
			"/font.ttf": (_req, res) => {
				res.setHeader("Access-Control-Allow-Origin", "*");
				void fontSent.then(() => res.end(TEST_FONT));
			},
		},
	));
});

test.afterAll(closeServers);

interface Widget {
	/** The host page's body and its styles. */
	body?: string;
	css?: string;
	csp?: boolean;
	autoResize?: AutoResize;
	/** Markup around the widget on the page; it needs a `#mount`. */
	around?: string;
	/** The `style` option of the component. */
	style?: Record<string, string>;
	dimensions?: { width: number | string; height: number | string };
}

/** Renders a widget and returns its frame. */
async function render(page: Page, widget: Widget): Promise<Frame> {
	await page.goto(consumerOrigin);
	const query = new URLSearchParams({
		body: widget.body ?? "",
		css: widget.css ?? "",
		autoResize: JSON.stringify(widget.autoResize ?? BOTH),
		...(widget.csp && { csp: "" }),
	});
	await page.evaluate(
		async ({ url, around, style, dimensions }) => {
			if (around) document.body.innerHTML = around;
			const libraryUrl = "/library.js";
			const { create } = await import(libraryUrl);
			window.instance = create({
				tag: "browser-auto-width",
				url,
				props: {},
				dimensions,
				style,
			})();
			window.sizes = [];
			window.instance.event.on("resize", (size) => {
				window.sizes.push(size);
			});
			await window.instance.render("#mount");
		},
		{
			url: `${hostOrigin}/host?${query}`,
			around: widget.around ?? "",
			style: widget.style ?? {},
			dimensions: widget.dimensions ?? { width: 400, height: 100 },
		},
	);
	return widgetDocument(page, hostOrigin);
}

/** The iframe's outer size on the page. */
const iframeSize = (page: Page) =>
	page.locator("iframe").evaluate((iframe) => {
		const { width, height } = iframe.getBoundingClientRect();
		return `${width}x${height}`;
	});

const expectSize = (page: Page, size: string) =>
	expect.poll(() => iframeSize(page)).toBe(size);

/** Whether the widget's content needs more room than the iframe gives it. */
const overflows = (host: Frame) =>
	host.evaluate(() => {
		const root = document.documentElement;
		return (
			root.scrollWidth > root.clientWidth ||
			root.scrollHeight > root.clientHeight
		);
	});

/**
 * Checks that the content fits. The widget learns its new size later than the
 * page, from another process.
 */
const expectNoOverflow = (host: Frame) =>
	expect.poll(() => overflows(host)).toBe(false);

/** Runs a change in the widget, such as a new style for `#card`. */
const change = (host: Frame, script: string) => host.evaluate(script);

const box = (style: string, content = "") =>
	`<div id="card" style="${style}">${content}</div>`;

test("the iframe follows content that gets wider and narrower", async ({
	page,
}) => {
	const host = await render(page, { body: box("width:300px;height:80px") });
	await expectSize(page, "300x80");
	await change(host, 'card.style.width = "620.3px"');
	await expectSize(page, "621x80");
	await change(host, 'card.style.width = "150px"; card.style.height = "40px"');
	await expectSize(page, "150x40");
	await expectNoOverflow(host);
	// One report for each change, so neither side keeps moving the other.
	expect(await page.evaluate(() => window.sizes)).toEqual([
		{ width: 300, height: 80 },
		{ width: 621, height: 80 },
		{ width: 150, height: 40 },
	]);
});

// One line in a box that keeps its own size, so only the font changes the width.
for (const [change, text, size] of [
	["wider", "xxxxxx", "480x50"],
	["narrower", "mmmmmmmmmm", "40x50"],
] as const)
	for (const start of ["before", "after"] as const)
		test(`the iframe follows text that gets ${change} by a font requested ${start} the widget starts`, async ({
			page,
		}) => {
			const face =
				'@font-face{font-family:Late;src:url("/font.ttf");font-display:swap}';
			const requested = page.waitForRequest(/font\.ttf/);
			const host = await render(page, {
				css: `#card{font:40px/50px Late,monospace;white-space:nowrap} ${start === "before" ? face : ""}`,
				body: `<div id="card">${text}</div>${start === "before" ? '<script>document.fonts.load("40px Late", "xm")</script>' : ""}`,
			});
			if (start === "after")
				await host.evaluate((face) => {
					const style = document.createElement("style");
					style.textContent = face;
					document.head.append(style);
				}, face);
			await requested;
			// The width of the first font, which the browser chooses.
			await expect.poll(() => iframeSize(page)).toMatch(/^\d+x50$/);
			await page.waitForTimeout(300);
			expect(await iframeSize(page)).not.toBe(size);

			sendFont();
			await expectSize(page, size);
			await expectNoOverflow(host);
		});

test("following only the width leaves the height alone, and the other way round", async ({
	page,
}) => {
	await render(page, {
		body: box("width:300px;height:80px"),
		autoResize: { width: true },
	});
	await expectSize(page, "300x100");
	for (const autoResize of [true, { height: true }]) {
		await render(page, { body: box("width:300px;height:80px"), autoResize });
		await expectSize(page, "400x80");
	}
});

test("text takes one line while there is room, and wraps in a narrow container", async ({
	page,
}) => {
	const host = await render(page, {
		body: '<div id="card">words that can wrap in a narrow page</div>',
		// Room for the glyphs of any font, which would stick out of a tight line.
		css: "body{font:16px/32px sans-serif}",
		around: '<div id="mount" style="width:600px"></div>',
	});
	const width = async () => Number((await iframeSize(page)).split("x")[0]);
	const height = async () => Number((await iframeSize(page)).split("x")[1]);
	await expect.poll(height).toBe(32);
	const oneLine = await width();
	expect(oneLine).toBeGreaterThan(150);
	expect(oneLine).toBeLessThan(400);

	await page.locator("#mount").evaluate((mount) => {
		mount.style.width = "120px";
	});
	await expect.poll(width).toBe(120);
	await expect.poll(height).toBeGreaterThan(32);
	await expectNoOverflow(host);

	await page.locator("#mount").evaluate((mount) => {
		mount.style.width = "600px";
	});
	await expect.poll(() => iframeSize(page)).toBe(`${oneLine}x32`);
});

for (const [name, around] of [
	["an inline-block", '<div id="mount" style="display:inline-block"></div>'],
	["a flex item", '<div style="display:flex"><div id="mount"></div>side</div>'],
	[
		"a grid cell",
		'<div style="display:grid;justify-items:start"><div id="mount"></div></div>',
	],
	["a right-to-left page", '<div dir="rtl"><div id="mount"></div></div>'],
] as const) {
	test(`the iframe grows and shrinks inside ${name}`, async ({ page }) => {
		const host = await render(page, {
			body: box("width:300px;height:80px"),
			around,
		});
		await expectSize(page, "300x80");
		await change(host, 'card.style.width = "500px"');
		await expectSize(page, "500x80");
		await change(host, 'card.style.width = "120px"');
		await expectSize(page, "120x80");
	});
}

for (const [name, css, body, size] of [
	[
		"a right-to-left widget",
		"html{direction:rtl}",
		box("width:300px;height:80px"),
		"300x80",
	],
	[
		"content with a percentage width",
		"#card{width:50%}",
		'<div style="width:240px;height:30px"></div><div id="card">x</div>',
		"240",
	],
	[
		"a maximum width in pixels",
		"#card{max-width:220px}",
		`<div id="card">${"words ".repeat(80)}</div>`,
		"220",
	],
	[
		"a page with a percentage maximum",
		"html{max-width:50%}",
		box("width:300px;height:80px"),
		"300x80",
	],
	[
		"a page with a percentage minimum",
		"html{min-width:100%}",
		box("width:300px;height:80px"),
		"300x80",
	],
	[
		"body margins and padding",
		"body{margin:10px;padding:5px}",
		box("width:300px;height:80px"),
		"330x110",
	],
] as const) {
	test(`the natural width counts ${name}`, async ({ page }) => {
		await render(page, { css, body, autoResize: BOTH });
		await expect.poll(() => iframeSize(page)).toMatch(new RegExp(`^${size}`));
	});
}

for (const [name, style, css] of [
	[
		"a border-box border",
		{ border: "5px solid", boxSizing: "border-box", padding: "3px" },
		"",
	],
	["a content-box border", { border: "5px solid", padding: "3px" }, ""],
	[
		"a border under a global border-box rule",
		{ border: "8px solid" },
		"*{box-sizing:border-box}",
	],
] as const) {
	test(`the content fits an iframe with ${name}, and the wrapper shows all of it`, async ({
		page,
	}) => {
		const host = await render(page, {
			body: box("width:300px;height:80px"),
			around: `<style>${css}</style><div id="mount"></div>`,
			style,
		});
		await expectSize(page, "316x96");
		await expect
			.poll(() => host.evaluate(() => `${innerWidth}x${innerHeight}`))
			.toBe("300x80");
		expect(
			await page.locator("#mount > *").evaluate((wrapper) => {
				const { width, height } = wrapper.getBoundingClientRect();
				return `${width}x${height}`;
			}),
		).toBe("316x96");

		await page.locator("#mount").evaluate((mount) => {
			mount.style.width = "200px";
		});
		await expect
			.poll(() => iframeSize(page).then((size) => size.split("x")[0]))
			.toBe("200");
	});
}

test("measuring keeps the scroll positions inside the widget", async ({
	page,
}) => {
	const host = await render(page, {
		autoResize: { width: true },
		around: '<div id="mount" style="width:300px"></div>',
		css: "#row,#list{overflow:auto;height:60px} #wide{width:900px}",
		body: `<div id="row"><div id="wide">wide</div></div>
			<div id="list">${"words that wrap ".repeat(80)}</div>
			<p>${"more words ".repeat(400)}</p><p id="note">note</p>`,
	});
	await expect
		.poll(() => iframeSize(page).then((size) => size.split("x")[0]))
		.toBe("300");
	const positions = () =>
		host.evaluate(() => [
			document.querySelector("#row")?.scrollLeft,
			document.querySelector("#list")?.scrollTop,
			Math.round(scrollY),
		]);
	await host.evaluate(async () => {
		document.querySelector("#row")?.scrollTo(120, 0);
		document.querySelector("#list")?.scrollTo(0, 70);
		scrollTo(0, 400);
		await new Promise(requestAnimationFrame);
	});
	const before = await positions();
	expect(before).toEqual([120, 70, 400]);

	await host.evaluate(async () => {
		for (let step = 0; step < 5; step++) {
			const note = document.querySelector("#note");
			if (note) note.textContent = `note ${step}`;
			await new Promise(requestAnimationFrame);
			await new Promise(requestAnimationFrame);
		}
	});
	expect(await positions()).toEqual(before);
});

test("measuring keeps the scroll positions of a text field and in a shadow root", async ({
	page,
}) => {
	const host = await render(page, {
		autoResize: { width: true },
		around: '<div id="mount" style="width:300px"></div>',
		css: "input{width:50%} textarea{width:100%;height:40px}",
		body: `<input value="${"typed text ".repeat(20)}"><textarea>${"typed text ".repeat(60)}</textarea>
			<div id="shadow"></div><p>${"more words ".repeat(100)}</p><p id="note">note</p>`,
	});
	await expect
		.poll(() => iframeSize(page).then((size) => size.split("x")[0]))
		.toBe("300");
	const [before, after] = await host.evaluate(async () => {
		const tree = document
			.querySelector("#shadow")
			?.attachShadow({ mode: "open" });
		if (!tree) throw new Error("Expected a shadow root");
		tree.innerHTML = `<div style="overflow:hidden;height:40px">${"words ".repeat(300)}</div>`;
		const elements = [
			document.querySelector("input"),
			document.querySelector("textarea"),
			tree.firstElementChild,
		];
		elements[0]?.scrollTo(50, 0);
		elements[1]?.scrollTo(0, 30);
		elements[2]?.scrollTo(0, 60);
		const positions = () =>
			elements.map((element) => [element?.scrollLeft, element?.scrollTop]);
		const before = positions();
		for (let step = 0; step < 5; step++) {
			const note = document.querySelector("#note");
			if (note) note.textContent = `note ${step}`;
			await new Promise(requestAnimationFrame);
			await new Promise(requestAnimationFrame);
		}
		return [before, positions()];
	});
	expect(before).toEqual([
		[50, 0],
		[0, 30],
		[0, 60],
	]);
	expect(after).toEqual(before);
});

test("measuring keeps the scroll positions of a page that made up its own performance.memory", async ({
	page,
}) => {
	const host = await render(page, {
		around: '<div id="mount" style="width:300px"></div>',
		css: "input,textarea{display:block;width:100%} textarea{height:40px}",
		body: `<input value="${"typed text ".repeat(20)}"><textarea>${"typed text ".repeat(60)}</textarea>
			<p>${"more words ".repeat(100)}</p><p id="note">note</p>`,
		autoResize: { width: true },
	});
	await expect
		.poll(() => iframeSize(page).then((size) => size.split("x")[0]))
		.toBe("300");
	const [before, after] = await host.evaluate(async () => {
		// Scripts that report the memory do this in Firefox and Safari.
		if (!("memory" in performance))
			Object.defineProperty(performance, "memory", { value: {} });
		const fields = [...document.querySelectorAll("input,textarea")];
		const positions = () =>
			fields.map(({ scrollLeft, scrollTop }) => [scrollLeft, scrollTop]);
		for (const field of fields) field.scrollTo(30, 20);
		const before = positions();
		for (let step = 0; step < 5; step++) {
			const note = document.querySelector("#note");
			if (note) note.textContent = `note ${step}`;
			await new Promise(requestAnimationFrame);
			await new Promise(requestAnimationFrame);
		}
		return [before, positions()];
	});
	expect(before).toEqual([
		[30, 0],
		[0, 20],
	]);
	expect(after).toEqual(before);
});

test("measuring does not download a font for text that is not shown", async ({
	page,
}) => {
	const host = await render(page, {
		around: '<div id="mount" style="width:300px"></div>',
		css: `@font-face{font-family:hidden-font;src:url(/font.ttf)}
			dialog p{font-family:hidden-font;max-width:60ch}`,
		body: '<p id="note">note</p><dialog><p>help text</p></dialog>',
		autoResize: { width: true },
	});
	const status = await host.evaluate(async () => {
		// Scripts that report the memory do this in Firefox and Safari.
		if (!("memory" in performance))
			Object.defineProperty(performance, "memory", { value: {} });
		for (let step = 0; step < 5; step++) {
			const note = document.querySelector("#note");
			if (note) note.textContent = `note ${step}`;
			await new Promise(requestAnimationFrame);
			await new Promise(requestAnimationFrame);
		}
		return [...document.fonts].map((font) => font.status);
	});
	expect(status).toEqual(["unloaded"]);
});

test("measuring does not keep a page busy that changes when it scrolls", async ({
	page,
}) => {
	const host = await render(page, {
		autoResize: { width: true },
		css: "#row{overflow:auto;width:100%} #wide{width:900px}",
		around: '<div id="mount" style="width:300px"></div>',
		body: '<div id="row"><div id="wide">wide</div></div><p id="note"></p>',
	});
	const scrolls = await host.evaluate(async () => {
		const row = document.querySelector("#row");
		const note = document.querySelector("#note");
		let scrolls = 0;
		row?.addEventListener("scroll", () => {
			note?.setAttribute("data-scrolls", String(++scrolls));
		});
		row?.scrollTo(120, 0);
		await new Promise((resolve) => setTimeout(resolve, 1000));
		return scrolls;
	});
	expect(scrolls).toBeLessThan(5);
});

test("measuring leaves the page's own inline styles as they were, under a strict CSP too", async ({
	page,
}) => {
	const host = await render(page, {
		csp: true,
		css: "#card{height:40px} .wide{width:500px} .narrow{width:200px}",
		body: '<div id="card" class="narrow"></div>',
		autoResize: { ...BOTH, element: "#card" },
	});
	await expectSize(page, "200x40");
	await change(
		host,
		'card.style.setProperty("max-width", "450px", "important"); card.style.transition = "width 0s"; card.className = "wide"',
	);
	await expectSize(page, "450x40");
	expect(
		await host.evaluate(() => {
			const { style } = document.querySelector("#card") as HTMLElement;
			return [
				style.maxWidth,
				style.transitionProperty,
				style.width + style.minWidth + style.display + style.flexShrink,
				style.getPropertyPriority("max-width"),
				document.documentElement.hasAttribute("style"),
				document.body.hasAttribute("style"),
			];
		}),
	).toEqual(["450px", "width", "", "important", false, false]);
	expect(await host.evaluate(() => card.getBoundingClientRect().width)).toBe(
		450,
	);
});

test.describe("one element", () => {
	const element = "#card";

	test("is followed when it comes late, is replaced, and comes back", async ({
		page,
	}) => {
		const host = await render(page, {
			body: "<p>Loading, with text that is not counted</p>",
			autoResize: { ...BOTH, element },
		});
		await page.waitForTimeout(200);
		expect(await iframeSize(page)).toBe("400x100");

		const show = (width: number, height: number) =>
			host.evaluate(
				([width, height]) => {
					document.body.innerHTML = `<p>other</p><div id="card" style="width:${width}px;height:${height}px"></div>`;
				},
				[width, height],
			);
		await show(333, 44);
		await expectSize(page, "333x44");
		await show(222, 33);
		await expectSize(page, "222x33");

		await host.evaluate(() => {
			document.body.innerHTML = "<p>gone</p>";
		});
		await page.waitForTimeout(200);
		expect(await iframeSize(page)).toBe("222x33");
		await show(180, 60);
		await expectSize(page, "180x60");
	});

	test("is measured again when its width stops being fixed, and when a parent gets one", async ({
		page,
	}) => {
		const host = await render(page, {
			css: "i{display:block;height:20px;width:260px} .fixed{width:310px}",
			body: '<main><div id="card" class="fixed"><i></i></div></main>',
			autoResize: { ...BOTH, element },
		});
		await expectSize(page, "310x20");
		await change(host, 'card.className = ""');
		await expectSize(page, "260x20");
		await change(host, 'card.parentElement.className = "fixed"');
		await expectSize(page, "310x20");
		await change(
			host,
			'card.parentElement.className = ""; card.firstChild.style.width = "240px"',
		);
		await expectSize(page, "240x20");
	});

	test("does not take its own width when a query in a closed shadow root sets it", async ({
		page,
	}) => {
		const host = await render(page, {
			css: `#card{width:290px;height:20px}
				@container(max-width:100px){#card{width:50px!important}}
				i{display:block;width:215px;height:20px}`,
			body: '<div id="host"><div id="card"><i></i></div></div>',
			autoResize: { ...BOTH, element },
		});
		await expectSize(page, "290x20");
		await change(
			host,
			`document.querySelector("#host").attachShadow({ mode: "closed" }).innerHTML =
				'<div style="container-type:inline-size"><slot></slot></div>'`,
		);
		await change(host, 'card.append("")');
		await expectSize(page, "215x20");
	});

	test("keeps its width when a narrow page starts an ended animation again", async ({
		page,
	}) => {
		const host = await render(page, {
			css: `body{container-type:inline-size;font:16px/20px sans-serif}
				@keyframes open{from{width:0}} @keyframes fade{to{opacity:.5}}
				#panel{display:inline-block;width:200px;height:20px;animation:open .2s}
				@container(max-width:400px){#panel{display:none}}
				#card{min-width:450px} .fade{animation:fade .2s}`,
			body: `<div id="card"><div style="display:inline-block;width:500px">text</div><b id="panel">panel</b></div><i id="note">x</i>`,
			autoResize: { ...BOTH, element },
			dimensions: { width: 700, height: 300 },
		});
		await expectSize(page, "500x40");
		await page.evaluate(() => {
			window.sizes = [];
		});
		await host.evaluate(async () => {
			const note = document.querySelector("#note");
			for (let step = 0; step < 6; step++) {
				note?.classList.toggle("fade");
				await new Promise((resolve) => setTimeout(resolve, 300));
			}
		});
		expect(await page.evaluate(() => window.sizes)).toEqual([]);
	});

	test("keeps its height when a script animates over the animations of a query", async ({
		page,
	}) => {
		const host = await render(page, {
			css: `body{container-type:inline-size}
				@keyframes enter{from{opacity:0}} @keyframes breathe{from{height:41px}to{height:42px}}
				#panel{height:20px}
				@container(min-width:360px){#panel{animation:enter .1s,breathe 60s linear infinite}}`,
			body: `<div id="card"><div style="width:500px;height:20px"></div><div id="panel"></div></div>
				<i id="note">x</i>`,
			autoResize: { ...BOTH, element },
			dimensions: { width: 700, height: 300 },
		});
		// Not `finished`: a measurement replaces the animation, which rejects it.
		await host.waitForFunction(() => {
			const running = document.querySelector("#panel")?.getAnimations();
			return (
				running?.length === 1 &&
				(running[0] as CSSAnimation).animationName === "breathe"
			);
		});
		await host.evaluate(() => {
			document
				.querySelector("#panel")
				?.animate({ height: ["150px", "150px"] }, { duration: 1e7 });
		});
		await expectSize(page, "500x170");
		await page.evaluate(() => {
			window.sizes = [];
		});
		await host.evaluate(async () => {
			const note = document.querySelector("#note");
			for (let step = 0; step < 10; step++) {
				if (note) note.textContent = `${step}`;
				await new Promise((resolve) => setTimeout(resolve, 60));
			}
		});
		expect(await page.evaluate(() => window.sizes)).toEqual([]);
	});

	test("with a fixed width keeps the animations of its container queries", async ({
		page,
	}) => {
		const host = await render(page, {
			css: `#card{width:310px;container-type:inline-size}
				@keyframes fade{from{opacity:.2}}
				@container(min-width:300px){p{margin:0;animation:fade 60s}}`,
			body: '<main><div id="card"><p id="note">x</p></div></main>',
			autoResize: { width: true, element },
		});
		await expect
			.poll(() => iframeSize(page).then((size) => size.split("x")[0]))
			.toBe("310");
		const kept = await host.evaluate(async () => {
			const [animation] = document.getAnimations();
			let starts = 0;
			await new Promise((resolve) => setTimeout(resolve, 100));
			document.addEventListener("animationstart", () => starts++);
			for (let step = 0; step < 5; step++) {
				card.style.outline = `${step}px solid`;
				await new Promise(requestAnimationFrame);
				await new Promise(requestAnimationFrame);
			}
			return [
				animation !== undefined && animation === document.getAnimations()[0],
				starts,
			];
		});
		expect(kept).toEqual([true, 0]);
	});

	for (const [name, css, content, size] of [
		["with its own width", "#card{width:250px}", "x", "250"],
		[
			"that fills its parent",
			"",
			'<i style="display:block;width:260px"></i>',
			"260",
		],
		["in a parent with its own width", "main{width:270px}", "x", "270"],
		[
			"in a flex row, with a width it may give up",
			"main{display:flex} #card{width:280px}",
			"x",
			"280",
		],
		[
			"with a maximum width it does not reach",
			"#card{max-width:700px}",
			'<i style="display:block;width:290px"></i>',
			"290",
		],
		[
			"with a minimum width it exceeds",
			"#card{min-width:100px}",
			'<i style="display:block;width:255px"></i>',
			"255",
		],
		[
			"that is inline",
			"#card{display:inline}",
			'<i style="display:inline-block;width:245px"></i>',
			"245",
		],
		[
			"in a fixed overlay",
			"main{position:fixed;inset:0}",
			'<i style="display:block;width:235px"></i>',
			"235",
		],
		[
			"that is itself fixed",
			"#card{position:fixed;left:0;right:0}",
			'<i style="display:block;width:225px"></i>',
			"225",
		],
		[
			"in a parent without a box",
			"main{display:contents}",
			'<i style="display:block;width:215px"></i>',
			"215",
		],
		// The styles alone seem to tell these widths, and would be wrong.
		[
			"with its own width and a smaller limit",
			"#card{width:400px;max-width:285px}",
			"x",
			"285",
		],
		[
			"with a limit, in a parent with a larger minimum",
			"main{min-width:300px} #card{max-width:205px}",
			"x",
			"205",
		],
		[
			"limited to a share of a parent with its own width",
			"main{width:275px} #card{max-width:50%}",
			"x",
			"275",
		],
		[
			"in a parent with a height and a ratio",
			"main{height:90px;aspect-ratio:3}",
			"x",
			"270",
		],
		[
			"in a floated parent that something else holds open",
			"main{float:left} main::before{content:'';display:block;width:265px;height:9px}",
			"x",
			"265",
		],
		[
			"beside a float that leaves the same room on every page",
			"body{min-width:300px} main::before{content:'';float:left;height:9px;width:calc(100% - 100px)} #card{overflow:hidden}",
			"x",
			"100",
		],
	] as const) {
		test(`${name} gets its width`, async ({ page }) => {
			const host = await render(page, {
				css: `i{height:20px} ${css}`,
				body: `<main><div id="card">${content}</div></main>`,
				autoResize: { width: true, element },
			});
			const width = () => iframeSize(page).then((size) => size.split("x")[0]);
			await expect.poll(width).toBe(size);
			// Still right once the iframe has that width.
			await change(host, 'document.body.append(document.createElement("b"))');
			await page.waitForTimeout(100);
			expect(await width()).toBe(size);
			// And from an iframe that is narrower.
			await page.evaluate(() => window.instance.resize({ width: 90 }));
			await change(host, 'document.body.append(document.createElement("b"))');
			await page.waitForTimeout(100);
			await page.evaluate(() => window.instance.resize({ width: 800 }));
			await change(
				host,
				`card.style.setProperty("outline", "1px solid"); card.append("")`,
			);
			expect(await page.evaluate(() => window.sizes.length)).toBeLessThan(8);
		});
	}
});

for (const [name, css, body] of [
	[
		"is as wide as the window plus a margin",
		"body{margin:8px} #card{width:100vw;height:30px}",
		'<div id="card"></div>',
	],
	[
		"swaps two layouts at a width between theirs",
		"#card{width:500px;height:50px} @media(min-width:450px){#card{width:300px}}",
		'<div id="card"></div>',
	],
] as const) {
	test(`autoResize stops with a warning when the content ${name}`, async ({
		page,
	}) => {
		const warned = page.waitForEvent("console", (message) =>
			message.text().includes("autoResize stopped"),
		);
		await render(page, {
			css,
			body,
			around: '<div id="mount" style="width:3000px"></div>',
		});
		expect((await warned).type()).toBe("warning");
		const settled = await iframeSize(page);
		await page.waitForTimeout(500);
		expect(await iframeSize(page)).toBe(settled);
		expect(await page.evaluate(() => window.sizes.length)).toBeLessThan(9);
	});
}

test("a fixed-size popup ignores the width too", async ({ page }) => {
	await page.goto(consumerOrigin);
	const query = new URLSearchParams({
		body: box("width:200px;height:50px"),
		css: "",
		autoResize: JSON.stringify(BOTH),
	});
	const sizes = await page.evaluate(async (url) => {
		const libraryUrl = "/library.js";
		const { create } = await import(libraryUrl);
		const instance = create({
			tag: "browser-auto-width-popup",
			url,
			context: "popup",
			props: {},
			dimensions: { width: 500, height: 300 },
		})();
		const sizes: unknown[] = [];
		instance.event.on("resize", (size: unknown) => sizes.push(size));
		await instance.render("#mount");
		await new Promise((resolve) => setTimeout(resolve, 500));
		await instance.close();
		return sizes;
	}, `${hostOrigin}/host?${query}`);
	expect(sizes).toEqual([]);
});

for (const [name, following] of [
	["the page", BOTH],
	["the element", { width: true, height: true, element: "#card" }],
] satisfies [string, AutoResize][]) {
	test(`an empty box keeps the width until it has content, following ${name}`, async ({
		page,
	}) => {
		const host = await render(page, {
			autoResize: following,
			css: "#card{min-height:120px}",
			body: '<div id="card"></div>',
		});
		await expectSize(page, "400x120");
		await change(
			host,
			`card.innerHTML = '<div style="width:300px;height:150px"></div>'`,
		);
		await expectSize(page, "300x150");
		await change(host, 'card.innerHTML = ""');
		await expectSize(page, "300x120");
	});

	test(`a size container keeps the width, following ${name}`, async ({
		page,
	}) => {
		await render(page, {
			autoResize: following,
			body: box("container-type:inline-size;height:80px", "Pay"),
		});
		await expectSize(page, "400x80");
	});

	test(`measuring does not replay animations or go on for ever, following ${name}`, async ({
		page,
	}) => {
		const host = await render(page, {
			autoResize: following,
			css: `
				#card{width:100%}
				#query{container-type:inline-size;height:20px}
				@keyframes fade{from{opacity:0}}
				@container (min-width:300px){
					#once{animation:fade .1s}
					#stays{animation:fade .1s forwards}
					#runs{animation:fade 60s infinite}
				}
				@container (max-width:299px){#moves{opacity:.5}}
				#moves{transition:opacity .1s}`,
			body: box(
				"",
				`<div id="query"><p id="once"></p><p id="stays"></p><p id="runs"></p><p id="moves"></p></div>
				<div style="width:350px;height:30px"></div><i id="text"></i>`,
			),
			dimensions: { width: 350, height: 100 },
		});
		await expect.poll(() => iframeSize(page)).toMatch(/^350x/);
		await page.waitForTimeout(500);
		const [events, runningFor] = await host.evaluate(async () => {
			const heard: string[] = [];
			for (const name of ["animationend", "transitionend"])
				document.addEventListener(name, (event) =>
					heard.push(`${name} ${(event.target as Element).id}`),
				);
			const runs = () =>
				Number(
					document
						.getAnimations()
						.find(
							({ effect }) => (effect as KeyframeEffect).target?.id === "runs",
						)?.currentTime,
				);
			const before = runs();
			(document.querySelector("#text") as Element).textContent = "!";
			await new Promise((resolve) => setTimeout(resolve, 1000));
			return [heard, runs() - before];
		});
		expect(events).toEqual([]);
		expect(runningFor).toBeGreaterThan(900);
	});
}

test("measuring does not replay animations on a page too busy to draw", async ({
	page,
}) => {
	const host = await render(page, {
		autoResize: { width: true, height: true, element: "#card" },
		css: `
			#card{width:100%}
			#query{container-type:inline-size;height:20px}
			@keyframes fade{from{opacity:0}}
			@container (min-width:300px){#stays{animation:fade .1s forwards}}
			@container (max-width:299px){#moves{opacity:.5}}
			#moves{transition:opacity .1s}`,
		body: box(
			"",
			`<div id="query"><p id="stays"></p><p id="moves"></p></div>
			<div style="width:350px;height:30px"></div><i id="text"></i>`,
		),
		dimensions: { width: 350, height: 100 },
	});
	await expect.poll(() => iframeSize(page)).toMatch(/^350x/);
	await page.waitForTimeout(500);
	const events = await host.evaluate(async () => {
		const heard: string[] = [];
		for (const name of ["animationend", "transitionend"])
			document.addEventListener(name, (event) =>
				heard.push(`${name} ${(event.target as Element).id}`),
			);
		let busy = true;
		// Blocks after each frame, so the browser announces every end late.
		const block = () => {
			setTimeout(() => {
				const until = performance.now() + 150;
				while (performance.now() < until);
			});
			if (busy) requestAnimationFrame(block);
		};
		(document.querySelector("#text") as Element).textContent = "!";
		requestAnimationFrame(block);
		await new Promise((resolve) => setTimeout(resolve, 1000));
		busy = false;
		return heard;
	});
	expect(events).toEqual([]);
});

test("the page hears its own transition end that has a delay and no duration", async ({
	page,
}) => {
	const host = await render(page, {
		css: `
			#panel{height:60px;transition:height .3s,visibility 0s .3s}
			#panel.closed{height:0;visibility:hidden}`,
		body: box("width:200px;line-height:20px", '<div id="panel"></div>Pay'),
	});
	await expectSize(page, "200x80");
	const heard = await host.evaluate(async () => {
		const panel = document.querySelector("#panel") as HTMLElement;
		const ended: string[] = [];
		panel.addEventListener("transitionend", ({ propertyName }) =>
			ended.push(propertyName),
		);
		panel.classList.add("closed");
		await new Promise((resolve) => setTimeout(resolve, 1000));
		return ended.sort();
	});
	expect(heard).toEqual(["height", "visibility"]);
	await expectSize(page, "200x20");
});

test("a frame in the page that reports its size does not start endless measuring", async ({
	page,
}) => {
	const inner = `<body>card<script>
		const tell = () => parent.postMessage(document.body.offsetHeight, "*");
		addEventListener("resize", tell); tell();
	</script>`;
	for (const apply of ["frame.height = data", "note.textContent = data"]) {
		const host = await render(page, {
			autoResize: { width: true, height: true, element: "#card" },
			body: `<div id="card"><div style="width:350px">pay</div>
				<iframe id="frame" style="width:100%;border:0"></iframe><p id="note"></p></div>
				<script>
					window.rounds = 0;
					addEventListener("message", ({ data }) => {
						if (typeof data !== "number") return;
						rounds++;
						const frame = document.querySelector("#frame");
						const note = document.querySelector("#note");
						${apply};
					});
				</script>`,
		});
		await host.evaluate((srcdoc) => {
			(document.querySelector("#frame") as HTMLIFrameElement).srcdoc = srcdoc;
		}, inner);
		const rounds = () =>
			host.evaluate(() => (window as unknown as { rounds: number }).rounds);
		await expect.poll(rounds).toBeGreaterThan(0);
		await page.waitForTimeout(2000);
		const before = await rounds();
		await page.waitForTimeout(2000);
		expect(await rounds()).toBeLessThan(before + 10);
	}
});

test("a frame in the page keeps its scroll position", async ({ page }) => {
	const host = await render(page, {
		autoResize: { width: true, height: true, element: "#card" },
		body: box(
			"",
			`<iframe id="frame" style="width:100%;height:60px;border:0" srcdoc="<!doctype html><p>${"terms ".repeat(900)}"></iframe><i id="text"></i>`,
		),
	});
	const scrollTop = () =>
		host.evaluate(() => {
			const frame = document.querySelector("#frame") as HTMLIFrameElement;
			return frame.contentDocument?.scrollingElement?.scrollTop;
		});
	await host.evaluate(() => {
		const frame = document.querySelector("#frame") as HTMLIFrameElement;
		frame.contentWindow?.scrollTo(0, 300);
	});
	expect(await scrollTop()).toBe(300);
	await change(host, 'document.querySelector("#text").textContent = "!"');
	await page.waitForTimeout(300);
	expect(await scrollTop()).toBe(300);
});

/** Runs `check` in a browser of its own, started with these options. */
async function inOwnBrowser(
	browserName: string,
	options: LaunchOptions,
	contextOptions: BrowserContextOptions,
	check: (page: Page) => Promise<void>,
): Promise<void> {
	const browser = await (browserName === "firefox" ? firefox : chromium).launch(
		options,
	);
	try {
		await check(await browser.newPage(contextOptions));
	} finally {
		await browser.close();
	}
}

test.describe("scroll bars that take space", () => {
	test.skip(
		({ browserName }) =>
			browserName === "webkit" ||
			(browserName === "firefox" && !process.env.DISPLAY),
		"WebKit always draws overlay scroll bars here, and Firefox only shows them on a display, such as that of xvfb-run",
	);
	const options: LaunchOptions = {
		ignoreDefaultArgs: ["--hide-scrollbars"],
		firefoxUserPrefs: { "ui.useOverlayScrollbars": 0 },
	};
	const onDisplay = (browserName: string): LaunchOptions => ({
		...options,
		headless: browserName !== "firefox",
	});
	/** How much of the window the widget's vertical scroll bar takes. */
	const barWidth = (host: Frame) =>
		host.evaluate(() => innerWidth - document.documentElement.clientWidth);
	const contentWidth = (host: Frame) =>
		host.evaluate(() => document.documentElement.clientWidth);

	for (const [name, widget] of [
		["when only the width is followed", { autoResize: { width: true } }],
		["when the page caps the height", { style: { maxHeight: "60px" } }],
		["when the page always shows one", { css: "html{overflow-y:scroll}" }],
	] as const) {
		test(`leave the content its width ${name}`, async ({ browserName }) => {
			await inOwnBrowser(
				browserName,
				onDisplay(browserName),
				{},
				async (page) => {
					const host = await render(page, {
						body: box("width:300px;height:200px"),
						...widget,
					});
					await expect.poll(() => contentWidth(host)).toBe(300);
					const bar = await barWidth(host);
					expect(bar).toBeGreaterThan(5);
					await page.waitForTimeout(800);
					expect(await contentWidth(host)).toBe(300);
					expect((await iframeSize(page)).split("x")[0]).toBe(
						String(300 + bar),
					);
				},
			);
		});
	}

	test("do not count while the height catches up", async ({ browserName }) => {
		await inOwnBrowser(
			browserName,
			onDisplay(browserName),
			{},
			async (page) => {
				const host = await render(page, {
					body: box("width:300px;height:200px"),
					dimensions: { width: 400, height: 50 },
				});
				await expectSize(page, "300x200");
				await change(host, 'card.style.height = "500px"');
				await expectSize(page, "300x500");
				await page.waitForTimeout(500);
				expect(
					await page.evaluate(() =>
						window.sizes.every(
							(size) => (size as { width: number }).width === 300,
						),
					),
				).toBe(true);
			},
		);
	});

	test("leave text its line when its glyphs are taller than that line", async ({
		browserName,
	}) => {
		await inOwnBrowser(
			browserName,
			onDisplay(browserName),
			{},
			async (page) => {
				const host = await render(page, {
					css: "body{font:40px/20px sans-serif}",
					body: '<div style="height:80px"></div><div id="card">Pay now please</div>',
				});
				await expect.poll(() => barWidth(host)).toBeGreaterThan(5);
				const cardHeight = () =>
					host.evaluate(() => card.getBoundingClientRect().height);
				await expect.poll(cardHeight).toBe(20);
				await page.waitForTimeout(800);
				expect(await cardHeight()).toBe(20);
				expect((await iframeSize(page)).split("x")[1]).toBe("100");
				expect(await page.evaluate(() => window.sizes.length)).toBeLessThan(5);
			},
		);
	});

	test("leave room below content that is wider than its container", async ({
		browserName,
	}) => {
		await inOwnBrowser(
			browserName,
			onDisplay(browserName),
			{},
			async (page) => {
				const host = await render(page, {
					body: box("width:500px;height:80px"),
					around: '<div id="mount" style="width:200px"></div>',
				});
				await expect
					.poll(() =>
						host.evaluate(() => document.documentElement.clientHeight),
					)
					.toBe(80);
				await page.waitForTimeout(500);
				expect(await barWidth(host)).toBe(0);
				expect(
					await host.evaluate(() => document.documentElement.clientHeight),
				).toBe(80);
			},
		);
	});
});

for (const percent of [90, 110, 125, 150]) {
	const scale = percent / 100;
	test(`text keeps its one line at ${percent}% zoom`, async ({
		browserName,
		browser,
	}) => {
		const check = async (page: Page) => {
			const host = await render(page, {
				css: "body{font:15px/20px sans-serif}",
				body: '<div id="card">x</div>',
			});
			for (const text of [
				"Pay now",
				"Pay EUR 12.50 with card",
				"Weiter zur Bestellung",
				"i",
				"Wählen Sie eine Zahlungsart aus",
			]) {
				await host.evaluate((text) => {
					card.textContent = text;
				}, text);
				// At most the pixels that the rounding needs, on both sides.
				await expect
					.poll(() =>
						host.evaluate(() => {
							const range = document.createRange();
							range.selectNodeContents(card);
							const { width, height } = range.getBoundingClientRect();
							return innerWidth - width < 3 && height <= 20;
						}),
					)
					.toBe(true);
				await expectNoOverflow(host);
				expect(
					await host.evaluate(() => card.getBoundingClientRect().height),
				).toBe(20);
			}
		};
		if (browserName === "webkit") {
			const page = await browser.newPage({ deviceScaleFactor: scale });
			await check(page);
			await page.close();
			return;
		}
		await inOwnBrowser(
			browserName,
			{
				args:
					browserName === "chromium"
						? [`--force-device-scale-factor=${scale}`]
						: [],
				firefoxUserPrefs: { "layout.css.devPixelsPerPx": String(scale) },
			},
			{ viewport: null },
			check,
		);
	});
}
