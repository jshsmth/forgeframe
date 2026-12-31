/**
 * Seeded pages, each a document, the followed element, and steps that change
 * something before each measurement.
 */
import { rng } from "../rng.mjs";

const TEXT =
	"pay with a card or a bank account and read the terms before you confirm ";
const words = (random, max) =>
	Array.from({ length: 1 + random.int(max) }, () =>
		random.pick(TEXT.trim().split(" ")),
	).join(" ");

/**
 * A transition of a size keeps its first value until it ends, so that a slow
 * machine reads the same size as a fast one.
 */
const JUMP = ".05s steps(1, end)";

/** Styles that combine freely; an empty string leaves the property alone. */
const DISPLAYS = [
	..."block block block block inline-block inline flex inline-flex grid inline-grid table inline-table flow-root list-item contents".split(
		" ",
	),
];
const WIDTHS = [
	"",
	"",
	"",
	"",
	"100%",
	"100%",
	"250px",
	"320.3px",
	"50%",
	"calc(100% - 20px)",
	"max-content",
	"min-content",
	"fit-content",
	"20em",
	"30vw",
	"clamp(120px, 50%, 300px)",
	"calc(200px + max(0px, 100px - abs(100% - 350px)))",
	"40cqw",
];
const MAX_WIDTHS = [
	"",
	"",
	"",
	"",
	"220px",
	"600px",
	"50%",
	"100%",
	"calc(100% - 10px)",
	"min(400px, 90%)",
	"max-content",
	"min-content",
	"20em",
];
const MIN_WIDTHS = [
	"",
	"",
	"",
	"",
	"0",
	"100px",
	"300px",
	"50%",
	"100%",
	"min-content",
	"max(10%, 80px)",
];
const EXTRAS = [
	"padding:10px",
	"padding:5%",
	"border:3px solid",
	"margin:0 auto",
	"margin:10px 5%",
	"margin-left:-20px",
	"box-sizing:border-box;padding:12px",
	"float:left",
	"float:right",
	"position:absolute",
	"position:absolute;left:10px;right:10px",
	"position:fixed;left:0;right:0",
	"position:relative;left:5px",
	"position:sticky;top:0",
	"transform:scale(.5)",
	"transform:rotate(90deg)",
	"transform:rotate(10deg)",
	"zoom:1.25",
	"zoom:.8",
	"writing-mode:vertical-rl",
	"direction:rtl",
	"aspect-ratio:2",
	"height:90px;aspect-ratio:2",
	"max-width:200px",
	"max-width:200px;min-width:200px",
	"box-sizing:border-box;padding:0 12px;border:1px solid",
	"columns:2",
	"columns:120px",
	"container-type:inline-size",
	"container-type:size;height:60px",
	"contain:layout",
	"contain:size;height:50px",
	"contain:inline-size",
	"content-visibility:auto",
	"flex:1",
	"flex:1 1 200px",
	"flex:0 1 280px",
	"flex-wrap:wrap",
	"align-self:center",
	"justify-self:start",
	"white-space:nowrap",
	"overflow:auto",
	"overflow:hidden",
	"height:70px;overflow:auto",
	"font-size:5vw",
	`transition:width ${JUMP}`,
	`transition:all ${JUMP}`,
	"will-change:transform",
	`interpolate-size:allow-keywords;transition:width ${JUMP}`,
	"width:80%!important",
	"max-width:260px!important",
	"min-width:120px!important",
];
const PARENTS = [
	"",
	"",
	"",
	"width:270px",
	"width:800px",
	"width:50%",
	"max-width:420px",
	"display:flex",
	"display:flex;flex-wrap:wrap",
	"display:flex;flex-direction:column",
	"display:flex;flex-direction:column;align-items:flex-start",
	"display:inline-flex",
	"display:grid;grid-template-columns:1fr auto",
	"display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr))",
	"display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px",
	"display:grid;grid-template-columns:minmax(0,1fr) 100px",
	"display:inline-grid",
	"display:contents",
	"display:table-cell",
	"display:table",
	"display:inline-block",
	"position:fixed;inset:0",
	"position:absolute;left:20px",
	"position:absolute;inset:0 0 auto 0",
	"container-type:inline-size",
	"float:left",
	"columns:2",
	"width:max-content",
	"min-width:300px",
	"min-width:300px;max-width:500px",
	"height:120px;aspect-ratio:2",
	"padding:0 25px",
	"overflow:auto;height:120px",
	"overflow:hidden",
	"zoom:1.5",
	"transform:scale(2)",
	"transform:rotate(90deg)",
	"direction:rtl",
	"writing-mode:vertical-lr",
	"padding:0 10%",
];
/** Rows that a single card stands in, and what can take room from it there. */
const ROWS = [
	"display:flex;justify-content:center",
	"display:flex;justify-content:center",
	"display:flex;justify-content:center;padding:0 20px",
	"display:flex;border:4px solid;padding-left:7px",
	"display:flex;padding:0 30px;zoom:1.5",
	"display:flex;flex-direction:row-reverse",
	"display:flex;flex-wrap:wrap;justify-content:center",
	"display:flex;overflow:auto;height:90px",
	"display:flex;gap:30px",
	"display:grid;place-items:center",
	"display:grid;grid-template-columns:auto",
	"display:flex;scale:1.4",
	"width:270px;display:flex",
	"min-width:50%;display:flex",
];
const ROOTS = [
	"",
	"",
	"",
	"",
	"",
	"html{max-width:50%}",
	"html{min-width:100%}",
	"html{width:500px}",
	"html{width:90%!important}",
	"html{min-width:320px!important}",
	"html{margin:0 20px;padding:10px}",
	"html{display:flex}",
	"html{display:grid}",
	"html{display:inline-block}",
	"html{transform:scale(1.5)}",
	"html{zoom:1.1}",
	"html{container-type:inline-size}",
	"html{position:relative}",
	"html{direction:rtl}",
	"html{writing-mode:vertical-rl}",
	`html{transition:all ${JUMP}}`,
	"html{overflow-y:scroll}",
	"html{font-size:4vw}",
	"html{box-sizing:border-box;border:2px solid}",
	"body{margin:0}",
	"body{margin:0;padding:15px}",
	"body{margin:0 auto;max-width:480px}",
	"body{width:620.3px}",
	"body{width:60%}",
	"body{display:flex}",
	"body{display:grid;place-items:center}",
	"body{float:left}",
	"body{position:absolute}",
	"body{container-type:inline-size}",
	"body{height:100px;overflow:auto}",
	"body{zoom:1.2}",
	"body{line-height:20px;font:16px/20px monospace}",
	"*{box-sizing:border-box}",
	`*{transition:all ${JUMP}}`,
];

/** What the pages of the generator are made of. `id` makes names unique. */
const CONTENTS = {
	text: (r) => `<p>${words(r, 30)}</p>`,
	short: (r) => `<b>${words(r, 3)}</b>`,
	naked: (r) => words(r, 12),
	fixedBox: (r) =>
		`<div style="width:${r.pick([40, 260, 350, 612.5])}px;height:${10 + r.int(60)}px"></div>`,
	percentBox: (r) =>
		`<div style="width:${r.pick([30, 100])}%;height:20px">${words(r, 5)}</div>`,
	row: (r, id) =>
		`<div class="scrolls" id="row${id}" style="overflow:auto;${r.pick(["", "height:40px;", "width:200px;", "width:50%;", "max-width:300px;"])}${r.pick(["", "", "scroll-behavior:smooth;", "scroll-snap-type:x mandatory;", "direction:rtl;"])}"><div style="width:${r.pick([500, 900, 1500])}px;height:${r.pick([20, 90])}px;scroll-snap-align:start">wide</div></div>`,
	list: (r, id) =>
		`<div class="scrolls" id="list${id}" style="overflow:${r.pick(["auto", "hidden", "scroll"])};height:${30 + r.int(40)}px;${r.pick(["", "width:180px", "max-width:50%", "position:relative"])}">${TEXT.repeat(4 + r.int(10))}</div>`,
	nested: (_r, id) =>
		`<div class="scrolls" id="outer${id}" style="overflow:auto;height:60px">${TEXT.repeat(6)}<div class="scrolls" id="inner${id}" style="overflow:auto;height:40px">${TEXT.repeat(8)}</div>${TEXT.repeat(3)}</div>`,
	pinned: (_r, id) =>
		`<div style="position:relative;height:50px"><div class="scrolls" id="pinned${id}" style="position:absolute;inset:0;overflow:auto">${TEXT.repeat(9)}</div></div>`,
	overlay: (_r, id) =>
		`<div class="scrolls" id="overlay${id}" style="position:fixed;left:0;right:0;bottom:0;height:40px;overflow:auto">${TEXT.repeat(12)}</div>`,
	textarea: (r, id) =>
		`<textarea class="scrolls" id="area${id}" style="${r.pick(["", "width:100%", "width:50%;height:30px"])}">${TEXT.repeat(6)}</textarea>`,
	input: (_r, id) =>
		`<input class="scrolls" id="input${id}" style="width:40%" value="${TEXT.repeat(2)}">`,
	shadow: (_r, id) => `<div class="shadow" id="host${id}"><i>slotted</i></div>`,
	deepShadow: (_r, id) => `<div class="deep-shadow" id="deep${id}"></div>`,
	closedShadow: (_r, id) =>
		`<div class="closed-shadow" id="closed${id}"></div>`,
	frame: (r, id) =>
		`<iframe class="frame" id="frame${id}" style="border:0;height:50px;width:${r.pick(["100%", "50%", "250px"])}"></iframe>`,
	query: (r, id) => {
		const at = r.pick([150, 299, 300, 351, 500, 800]);
		const style = r.pick([
			"container-type:inline-size;height:20px",
			"container-type:inline-size;min-height:20px",
			"container-type:size;height:30px",
			"container-type:inline-size;width:50%",
		]);
		return `<div style="${style}"><style nonce="n">
			@container (${r.pick([`min-width:${at}px`, `max-width:${at}px`, `min-width:${at}px) and (max-width:${at + 200}px`])}) {
				#once${id}{animation:fade .05s}
				#stays${id}{animation:fade .05s forwards}
				#runs${id}{animation:fade 60s infinite, slide 90s infinite}
				#runs${id}::before{content:"·";animation:fade 70s infinite}
				#moves${id}{opacity:.5;translate:10px}
				#scrolls${id}{height:30px}
				#idle${id}{animation:fade 60s paused}
			}
			#moves${id}{transition:opacity ${r.pick([".05s", "30s"])}, translate 20s}
			#unit${id}{height:10px;width:50cqw;transition:width ${JUMP}}
			</style><p id="once${id}">a</p><p id="stays${id}">b</p><p id="runs${id}">c</p><p id="moves${id}">d</p><p id="idle${id}">e</p><div id="unit${id}"></div><div class="scrolls" id="scrolls${id}" style="height:25px;overflow:auto">${TEXT.repeat(8)}</div></div>`;
	},
	animated: (r, id) =>
		`<p id="plain${id}" style="animation:${r.pick(["fade 60s infinite", "fade .05s forwards", "fade .05s", "slide 40s 2 alternate", "fade 60s -20s", "grow 50s infinite"])}">x</p>`,
	scripted: (_r, id) => `<p class="scripted" id="scripted${id}">script</p>`,
	changing: (_r, id) =>
		`<p class="changing" id="changing${id}" style="transition:opacity 30s,width ${JUMP};width:80px">t</p>`,
	svg: (r) =>
		`<svg width="${r.pick(["100%", "120"])}" viewBox="0 0 100 40"><rect width="60" height="20"/><foreignObject width="80" height="20"><div class="scrolls" style="overflow:auto;height:15px">${TEXT}</div></foreignObject></svg>`,
	image: () =>
		`<img alt="" style="max-width:100%" width="300" height="20" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='300' height='20'/%3E">`,
	table: (r) =>
		`<table style="width:${r.pick(["auto", "100%"])}"><tr><td>${words(r, 9)}</td><td style="width:30%">${words(r, 4)}</td></tr></table>`,
	float: (r) =>
		`<div style="float:left;width:90px;height:20px"></div>${words(r, 10)}<br clear="all">`,
	wrap: (r) =>
		`<div style="display:flex;flex-wrap:wrap;gap:4px">${"<i style='flex:1 0 90px;height:12px'></i>".repeat(2 + r.int(6))}</div>`,
	tiles: (r) =>
		`<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(80px,1fr))">${"<i style='height:12px'>g</i>".repeat(2 + r.int(6))}</div>`,
	columns: (r) => `<div style="columns:100px">${words(r, 40)}</div>`,
	vertical: (r) =>
		`<div style="writing-mode:vertical-rl;max-height:80px">${words(r, 10)}</div>`,
	details: (r) =>
		`<details ${r.pick(["", "open"])}><summary>more</summary>${words(r, 15)}</details>`,
	editable: (_r, id) =>
		`<div class="scrolls" id="edit${id}" contenteditable style="overflow:auto;height:30px">${TEXT.repeat(4)}</div>`,
	hidden: () => `<div style="display:none"><p>none</p></div>`,
	lazy: () =>
		`<div style="content-visibility:auto;contain-intrinsic-size:auto 40px"><p>${TEXT}</p></div>`,
	viewport: () => `<div style="width:50vw;height:10px"></div>`,
};
const CONTENT_NAMES = Object.keys(CONTENTS);

const KEYFRAMES =
	"@keyframes fade{from{opacity:.1}to{opacity:.9}}@keyframes slide{to{translate:30px}}@keyframes grow{to{height:40px}}";

/** Fills in what markup cannot say: inner trees, scripts and typed text. */
const SETUP = `
var scroller = (id, style = "") => '<div class="scrolls" id="' + id + '" style="overflow:auto;height:40px;' + style + '">' + ${JSON.stringify(TEXT)}.repeat(9) + '</div>';
for (const host of document.querySelectorAll(".shadow"))
	host.attachShadow({ mode: "open" }).innerHTML = "<slot></slot>" + scroller("in-" + host.id);
for (const host of document.querySelectorAll(".deep-shadow")) {
	const outer = host.attachShadow({ mode: "open" });
	outer.innerHTML = '<div id="mid-' + host.id + '"></div>' + scroller("up-" + host.id, "width:200px");
	outer.firstChild.attachShadow({ mode: "open" }).innerHTML = scroller("low-" + host.id);
}
var closedTrees = [];
for (const host of document.querySelectorAll(".closed-shadow")) {
	const tree = host.attachShadow({ mode: "closed" });
	tree.innerHTML = "<p>closed</p>";
	closedTrees.push(tree);
}
for (const frame of document.querySelectorAll(".frame")) {
	const inner = frame.contentDocument;
	inner.open();
	inner.write("<!doctype html><style nonce=n>@media(min-width:300px){p{color:red}}</style>" + scroller("in-" + frame.id) + "<p>" + ${JSON.stringify(TEXT)}.repeat(20) + "</p>");
	inner.close();
}
for (const element of document.querySelectorAll(".scripted"))
	element.animate({ opacity: [0, 1] }, { duration: 80000, iterations: 2 });
`;

/** Scrolls a part of the areas, to places that differ. */
const scrollSome = (random) => {
	const share = random.pick([0.3, 0.7, 1]);
	const seed = random.int(1000);
	return `{ let at = ${seed};
	for (const tree of trees(document)) {
		for (const element of tree.querySelectorAll(".scrolls")) {
			at = (at * 31 + 7) % 1000;
			if (at / 1000 > ${share}) continue;
			element.scrollTo({ left: element.id.startsWith("row") && getComputedStyle(element).direction === "rtl" ? -at % 200 : at % 200, top: 3 + (at % 70), behavior: "instant" });
		}
		if (tree.nodeType === 9 && tree.scrollingElement && at % 2) tree.scrollingElement.scrollTo({ top: at % 90, left: at % 11, behavior: "instant" });
	} }`;
};

const CHANGES = [
	(r) => `document.querySelector("#note").textContent = "${words(r, 25)}"`,
	(r) => `document.querySelector("#note").textContent = "${words(r, 3)}"`,
	() => `document.querySelector("#card").classList.toggle("other")`,
	() =>
		`{ const sheet = document.styleSheets[0]; sheet.insertRule("#card{outline:1px solid;max-width:333px}", sheet.cssRules.length) }`,
	() =>
		`{ const sheet = new CSSStyleSheet(); sheet.replaceSync("#note{display:inline-block;width:280px}"); document.adoptedStyleSheets = [sheet] }`,
	() => `document.querySelector("#main").style.width = "277px"`,
	() => `document.querySelector("#card").style.maxWidth = "210px"`,
	() =>
		`document.querySelector("#card").append(Object.assign(document.createElement("div"), { innerHTML: '<div style="width:404px;height:9px"></div>' }))`,
	() => `document.querySelector("#card").firstElementChild?.remove()`,
	() => `document.querySelector("#check").checked ^= 1`,
	() => `document.querySelector("#field").value = "typed ".repeat(9)`,
	() => `document.documentElement.classList.toggle("large")`,
	() =>
		`for (const d of document.querySelectorAll("details")) d.open = !d.open`,
	() =>
		`for (const e of document.querySelectorAll(".changing")) { e.style.opacity = ".3"; e.style.width = "190px" }`,
	() => `document.querySelector("#card").style.width = "240px"`,
	() => `document.querySelector("#card").style.removeProperty("width")`,
	() => "",
];

export const wrap = ({
	quirks = false,
	csp = false,
	css = "",
	rootStyle = "",
	body,
}) =>
	`${quirks ? "" : "<!doctype html>"}<html${rootStyle}><head>${csp ? `<meta http-equiv="Content-Security-Policy" content="style-src 'nonce-n'">` : ""}<style nonce="n">${KEYFRAMES}
	body{font:16px/20px sans-serif} ${css}</style></head><body>${body}</body></html>`;

/**
 * The page of this seed. The same seed always gives the same page. A plain one has
 * few styles, so that each of them decides: what a version concludes from ordinary
 * styles would not apply to a page where everything is unusual.
 */
export function randomPage(seed, isPlain = false) {
	const r = rng(seed * 7919 + 13);
	const plainOr = (choices) =>
		isPlain && r.chance(0.65) ? "" : r.pick(choices);
	const declarations = (property, value) =>
		value ? `${property}:${value};` : "";
	const extras = Array.from({ length: r.int(isPlain ? 2 : 4) }, () =>
		r.pick(EXTRAS),
	);
	const card = [
		`display:${plainOr(DISPLAYS) || "block"}`,
		declarations("width", plainOr(WIDTHS)),
		declarations("max-width", plainOr(MAX_WIDTHS)),
		declarations("min-width", plainOr(MIN_WIDTHS)),
		...extras,
	].join(";");
	const contents = Array.from({ length: 1 + r.int(5) }, (_, index) =>
		CONTENTS[r.pick(CONTENT_NAMES)](r, index),
	).join("\n");
	const outside = Array.from(
		{ length: r.int(isPlain && r.chance(0.7) ? 1 : 3) },
		(_, index) => CONTENTS[r.pick(CONTENT_NAMES)](r, `${index}out`),
	);
	const csp = r.chance(0.12);
	// A strict policy blocks style attributes, so only the sheet styles the page.
	const inline = r.pick([
		"",
		"",
		' style="color:red"',
		' style="max-width: 450px !important; transition: width 0s"',
		' style="COLOR : blue;;"',
		' style=""',
	]);
	const query = r.chance(0.25)
		? `@container (min-width:${r.pick([200, 300, 400])}px)${r.pick(["", " and (max-width:600px)"])}{#card{width:${r.pick(["200px", "auto", "90%", "350px"])}}}`
		: "";
	const cardMarkup = `<div id="card"${inline}>${contents}<i id="note">note</i></div>`;
	const css = [
		plainOr(ROOTS),
		plainOr(ROOTS),
		`#card{${card}} #card.other{max-width:300px;padding:4px} .large{font-size:21px}`,
		`#main{${plainOr(isPlain ? [...PARENTS, ...ROWS] : PARENTS)}} #outer{${plainOr(PARENTS)}}`,
		`#check:checked ~ #outer #card{width:315px}`,
		query,
		r.chance(0.1) ? "#card{animation:fade 30s infinite}" : "",
		r.chance(0.08) ? "@media(min-width:400px){#card{padding-left:17px}}" : "",
	].join("\n");
	const steps = Array.from({ length: 1 + r.int(3) }, () => ({
		before: r.chance(0.8) ? scrollSome(r) : "",
		// Without a pause, the page has not heard of its own scroll yet.
		settle: r.pick([0, 0, 60]),
		change: r.pick(CHANGES)(r),
		after: r.chance(0.3) ? scrollSome(r) : "",
		...(r.chance(0.2) && { resize: r.pick([260, 420, 777]) }),
	}));
	return {
		name: `${isPlain ? "plain" : "seed"} ${seed}`,
		html: wrap({
			quirks: r.chance(0.12),
			csp,
			css,
			rootStyle: r.pick([
				"",
				"",
				"",
				' style="color:green"',
				' style="width:90%"',
			]),
			body: `<input type="checkbox" id="check"${r.pick(["", " checked"])}><input id="field">
			<div id="outer"><main id="main">${outside[0] ?? ""}${cardMarkup}${outside[1] ?? ""}</main></div>`,
		}),
		width: r.pick([220, 351, 420, 640, 900]),
		height: r.pick([100, 300, 600]),
		target: r.chance(0.35) ? null : r.chance(0.04) ? "#card svg" : "#card",
		setup:
			SETUP +
			(r.chance(0.3) ? scrollSome(r) : "") +
			(r.chance(0.2)
				? `document.querySelector("${r.pick(["textarea", "#field", "[contenteditable]"])}")?.focus({preventScroll:true});`
				: ""),
		steps,
	};
}

const card = (style, content = "x", rest = {}) => ({
	html: wrap({
		css: `body{margin:0} #card{${style}} ${rest.css ?? ""}`,
		body: rest.body ?? `<main id="main"><div id="card">${content}</div></main>`,
		...rest.wrap,
	}),
	width: 700,
	height: 400,
	target: "#card",
	setup: SETUP + (rest.setup ?? ""),
	steps: [{ change: rest.change ?? "", ...rest.step }, {}],
	...rest.page,
});
const block = (width, height = 20) =>
	`<div style="width:${width}px;height:${height}px"></div>`;
const LONG = `<p>${TEXT.repeat(5)}</p>`;
const scrollAll = `for (const tree of trees(document)) for (const e of tree.querySelectorAll(".scrolls")) e.scrollTo({left:120,top:35,behavior:"instant"});`;
const area = (id, style) =>
	`<div class="scrolls" id="${id}" style="overflow:auto;height:40px;${style ?? ""}">${TEXT.repeat(9)}</div>`;

/** Pages written by hand, for what a random page rarely hits. */
export const EDGE_PAGES = Object.entries({
	"own width": card("width:250px", LONG),
	"own width wider than the content": card("width:400px"),
	"own width in no room": card("width:900px", LONG),
	"width from the parent": card("", LONG, { css: "main{width:270px}" }),
	"parent width wider than the content": card("", "x", {
		css: "main{width:270px}",
	}),
	"fills the page": card("", LONG),
	"fills the page, wider than it": card("", block(900)),
	"as wide as the page": card("", block(700)),
	"limit in pixels, reached": card("max-width:220px", LONG),
	"limit in pixels, not reached": card("max-width:700px", block(290)),
	"limit in pixels, wider than the page": card("max-width:900px", LONG),
	"share as a limit": card("max-width:50%", LONG),
	"minimum in pixels, larger": card(
		"min-width:300px;display:inline-block",
		block(260),
	),
	"minimum in pixels, wrapping content": card(
		"min-width:300px;display:inline-block",
		"words that take more room ".repeat(2),
		{ page: { width: 310 } },
	),
	"minimum as a share": card("min-width:50%;display:inline-block", block(60)),
	"minimum as a share of a fixed parent": card(
		"width:100px;min-width:50%",
		block(50),
		{ css: "main{width:800px}" },
	),
	"minimum as a share, shrinks to fit in a fixed parent": card(
		"display:inline-block;min-width:50%",
		block(260),
		{ css: "main{width:800px}" },
	),
	"maximum as a keyword": card("max-width:min-content", LONG),
	"minimum as a keyword": card("min-width:max-content;width:50px", LONG),
	"tracks that repeat at exactly their minimum": card("", block(80), {
		css: "main{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr))}",
	}),
	"tracks that repeat, with wide content": card("", block(300), {
		css: "main{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr))}",
	}),
	"a width that peaks at this room": card(
		"width:calc(200px + max(0px,100px - abs(100% - 700px)))",
		block(120),
	),
	"a width that peaks at this room and fits": card(
		"width:calc(200px + max(0px,100px - abs(100% - 700px)))",
		block(300),
	),
	"a container query for a range, and content that fits": card(
		"width:400px",
		block(700),
		{
			css: "main{container-type:inline-size} @container (min-width:300px) and (max-width:900px){#card{width:auto}}",
		},
	),
	"a container query for a range, and narrow content": card(
		"width:400px",
		block(100),
		{
			css: "main{container-type:inline-size} @container (min-width:300px) and (max-width:900px){#card{width:auto}}",
		},
	),
	"a container query for a range, and wide content": card(
		"width:400px",
		block(1000),
		{
			css: "main{container-type:inline-size} @container (min-width:300px) and (max-width:900px){#card{width:auto}}",
		},
	),
	"flex item with a width it may give up": card("width:280px", "x", {
		css: "main{display:flex}",
		body: `<main><div id="card">x</div><p>${TEXT}</p></main>`,
	}),
	...Object.fromEntries(
		Object.entries({
			"alone in a row": {},
			"alone in a row, squeezed": { content: LONG },
			"alone in a row, barely squeezed": {
				content: `<div style="max-width:700.4px">${LONG}</div>`,
			},
			"in a row with text": { row: `some text %` },
			"in a row with text, squeezed": { row: `${TEXT} %` },
			"in a row with a comment": { row: "<!-- some words --> %" },
			"in a row with a sibling": { row: `% <p>${TEXT.repeat(3)}</p>` },
			"in a row with a generated sibling": {
				css: `main::after{content:"${TEXT.repeat(3)}"}`,
				content: "a few words",
			},
			"in a row with margins": {
				style: "margin:0 40px",
				content: block(640),
			},
			"in a row with automatic margins": { style: "margin:0 auto" },
			"in a padded row, squeezed": {
				css: "main{padding:0 50px}",
				content: `${block(100)}${TEXT.repeat(2)}`,
			},
			"in a zoomed, padded row, squeezed": {
				css: "main{padding:0 50px;zoom:2}",
				content: LONG,
			},
			"zoomed in a padded row": {
				css: "main{padding:0 50px}",
				style: "zoom:1.7",
				content: LONG,
			},
			"in a row with a scroll bar": {
				css: "main{overflow:scroll;height:60px}",
				content: LONG,
			},
			"in a row, grows": { style: "flex-grow:1" },
			"in a row, with a basis": { style: "flex-basis:300px" },
			"in a row, with a share as its basis": { style: "flex-basis:50%" },
			"in a row, limited to a share": {
				style: "max-width:30%",
				content: LONG,
			},
			"in a row, with padding in shares": { style: "padding:0 5%" },
			"in a row, with a transition": {
				style: "transition:all .05s",
				content: LONG,
			},
			"in a row, limited in pixels": {
				style: "max-width:200px",
				content: LONG,
			},
			"in a row, a size container": { style: "container-type:inline-size" },
			"in a row, scrolled": { content: area("a") },
			"in a row, squeezed and scrolled": {
				content: area("a") + LONG,
			},
			"absolute in a row": { style: "position:absolute", content: LONG },
			"in a column": { css: "main{flex-direction:column}", content: LONG },
			"in a wrapping row": { css: "main{flex-wrap:wrap}", content: LONG },
			"in a row inside a container query": {
				css: "body{container-type:inline-size} @container(min-width:800px){#card{width:80%}}",
			},
			"in a row in a page with transitions": {
				css: "html{transition:all .05s}",
			},
			"in a row, with shares inside": {
				content: `${block(120)}<div style="width:80%">${TEXT}</div>`,
			},
		}).map(
			([
				name,
				{ content = "a few words", css = "", row = "%", style = "" },
			]) => {
				return [
					name,
					card(style, "", {
						css: `main{display:flex;justify-content:center} ${css}`,
						body: `<main id="main">${row.replace("%", () => `<div id="card">${content}</div>`)}</main>`,
						setup: scrollAll,
					}),
				];
			},
		),
	),
	"flex item that grows to its limit": card("flex:1;max-width:320px", LONG, {
		css: "main{display:flex}",
	}),
	"flex item in a line that wraps": card(
		"flex:1 1 200px;max-width:400px",
		LONG,
		{
			css: "main{display:flex;flex-wrap:wrap} b{flex:0 0 300px}",
			body: `<main><b>side</b><div id="card">${LONG}</div></main>`,
		},
	),
	"table cell": card("display:table-cell", LONG),
	"table with a width": card("display:table;width:300px", LONG),
	"table narrower than its content": card(
		"display:table;width:100px",
		block(260),
	),
	inline: card("display:inline", block(120)),
	"inline text over many lines": card("display:inline", TEXT.repeat(8)),
	contents: card("display:contents", block(120)),
	"fixed overlay": card("position:fixed;left:0;right:0", LONG),
	"limited, in a parent with a minimum": card("max-width:200px", "x", {
		css: "main{min-width:300px}",
	}),
	"in a limited box in a parent with a minimum": card("", "x", {
		css: "main{max-width:200px} body{min-width:300px}",
	}),
	"limited by its content, in a parent with a minimum": card(
		"max-width:min-content",
		LONG,
		{ css: "main{min-width:300px}" },
	),
	"parent with a minimum": card("", LONG, { css: "main{min-width:300px}" }),
	"parent that is always as wide": card("", "x", {
		css: "main{min-width:300px;max-width:300px}",
	}),
	"limited to a share of a fixed parent": card("max-width:50%", "x", {
		css: "main{width:270px}",
	}),
	"share of a fixed parent, limited to a share": card(
		"width:80%;max-width:50%",
		"x",
		{ css: "main{width:270px}" },
	),
	"height and ratio": card("height:100px;aspect-ratio:2"),
	"height and ratio, wide content": card("height:50px;aspect-ratio:2", LONG),
	"parent with height and ratio": card("", LONG, {
		css: "main{height:100px;aspect-ratio:3}",
	}),
	"page with only a delay": card("", LONG, {
		css: "html{transition:all 0s .05s}",
	}),
	"absolute with other places to go": card(
		"position:absolute;width:300px;left:420px;position-try-fallbacks:--small",
		LONG,
		{ css: "@position-try --small{width:100px;left:0}" },
	),
	"followed in a shadow root": card("", "", {
		body: '<main id="main" style="width:270px"></main>',
		setup: `document.querySelector("#main").attachShadow({mode:"open"}).innerHTML='<div id="card">x</div>';`,
		page: { target: "#main >>> #card" },
	}),
	"slotted into a closed shadow root": card("", "x", {
		body: '<my-card id="main" style="display:block"><div id="card">x</div></my-card>',
		setup: `document.querySelector("#main").attachShadow({mode:"closed"}).innerHTML='<div style="width:230px"><slot></slot></div>';`,
	}),
	"slotted into a shadow root": card("", "x", {
		setup: `document.querySelector("#main").attachShadow({mode:"open"}).innerHTML='<div style="width:230px"><slot></slot></div>';`,
	}),
	// Nothing tells that a plain box has a closed shadow root, so only the test sees
	// what is in it. The proof alone gets these wrong.
	...Object.fromEntries(
		Object.entries({
			"closed shadow root with a width": { inner: "width:230px" },
			"closed shadow root that gets a width": {
				steps: [
					{},
					{},
					{ change: `inner.style.width = "230px"` },
					{},
					{ change: `card.append("!")`, resize: 230 },
					{ change: `inner.style.width = ""`, resize: 700 },
					{},
				],
			},
			// Nothing changes size here, so only a full test would notice. No version
			// that ever skips the test can: they stay out of the count, and the report
			// lists them by name.
			"closed shadow root that gets the width it has": {
				isKnown: true,
				steps: [
					{ resize: 230 },
					{},
					{},
					{ change: `inner.style.width = "230px"` },
					{},
					{ resize: 500 },
					{},
				],
			},
			"closed shadow root that becomes a container": {
				isKnown: true,
				style: "width:400px",
				css: "@container (max-width:100px){#card{width:200px !important}}",
				steps: [
					{},
					{},
					{ change: `inner.style.containerType = "inline-size"` },
					{},
				],
			},
			"closed shadow root that leaves its parent": {
				css: "#host{width:300px}",
				steps: [
					{},
					{},
					{ change: `inner.style.cssText = "position:fixed;width:80%"` },
					{},
				],
			},
			"closed shadow root that is a container": {
				inner: "container-type:inline-size",
				style: "width:400px",
				css: "@container (max-width:100px){#card{width:200px !important}}",
			},
			"closed shadow root with a row, grows": {
				inner: "display:flex",
				style: "width:400px;flex-grow:1",
				css: "",
				width: 400,
			},
			"closed shadow root with a row, around a parent with a width": {
				inner: "display:flex",
				css: "main{width:270px}",
				body: `<div id="host"><main><div id="card">${LONG}</div></main></div>`,
			},
			"borders as wide as its parent may be": {
				style: "box-sizing:border-box;border:solid;border-width:0 35px",
				css: "main{max-width:70px}",
				body: `<div id="host"></div><main><div id="card">x</div></main>`,
			},
		}).map(
			([name, { inner = "", style = "", steps, width, isKnown, ...rest }]) => [
				name,
				card(style, "x", {
					body: `<div id="host"><div id="card">x</div></div>`,
					setup: `const root = document.querySelector("#host").attachShadow({mode:"closed"}); root.innerHTML = '<div style="${inner}"><slot></slot></div>'; window.inner = root.firstChild;`,
					page: {
						needsTest: true,
						isKnown,
						...(steps && { steps }),
						...(width && { width }),
					},
					...rest,
				}),
			],
		),
	),
	"wider than its parent by its margins, with a limit": card(
		"margin:0 -300px;max-width:200px",
		"x",
	),
	"in a parent as wide as its content, with a limit": card("", "x", {
		css: "main{min-width:max-content;max-width:300px}",
		body: `<main id="main">${block(400)}<div id="card">x</div></main>`,
	}),
	...Object.fromEntries(
		["position:absolute", "float:left"].map((style) => [
			`beside something wide in a parent with ${style}`,
			card("", "x", {
				css: `main{${style}}`,
				body: `<main id="main">${block(200)}<div id="card">x</div></main>`,
			}),
		]),
	),
	...Object.fromEntries(
		["scale:2", "zoom:2", "transform:scale(2)"].map((style) => [
			`in a parent that can only be 90px, ${style}`,
			card("", "x", {
				css: `main{min-width:90px;max-width:90px;${style}}`,
			}),
		]),
	),
	...Object.fromEntries(
		[
			["max-width:90%", `card.style.maxWidth = "210px"`],
			["max-width:210px", `card.style.maxWidth = "90%"`],
			["min-width:10px", `card.style.minWidth = "300px"`],
			["min-width:300px", `card.style.minWidth = "10px"`],
			["min-width:90%", `card.style.minWidth = "300px"`],
			["padding:0", `card.style.padding = "0 90px"`],
			["font-size:16px", `card.style.fontSize = "40px"`],
			["max-width:90%", `main.style.minWidth = "600px"`],
			["width:200px;max-width:400px", `card.style.maxWidth = "100px"`],
		].flatMap(([style, change]) =>
			["9s steps(2,end)", "9s steps(2,start)", ".05s steps(1,end)"].map(
				(time) => [
					`${style}, then ${change} in ${time}`,
					card(`transition:all ${time}`, "some text", {
						css: `#card{${style}} main{transition:all ${time}}`,
						page: { steps: [{}, {}, { change }, {}, { settle: 60 }] },
					}),
				],
			),
		),
	),
	"in the middle of getting another width": card(
		"width:200px;transition:width 9s steps(2,start)",
		LONG,
		{
			page: {
				steps: [{}, {}, { change: `card.style.width = "400px"` }, {}, {}],
			},
		},
	),
	...Object.fromEntries(
		["", "width:300px"].map((style) => [
			`scrolled away and back by the page, ${style || "natural"}`,
			card(style, LONG + area("a", "") + area("b", "scroll-behavior:smooth"), {
				change: scrollAll,
				page: {
					steps: [
						{ change: scrollAll },
						{},
						{},
						{ change: `a.scrollTop = 9; a.scrollTop = 35` },
						{},
						{ change: `a.scrollTop = 9; void a.offsetTop; a.scrollTop = 35` },
						{},
					],
				},
			}),
		]),
	),
	"parts of pixels around it": card("margin:0 10.1px;padding:0 3.3px", LONG, {
		page: { steps: [{}, {}, { resize: 333 }, {}, { resize: 471 }, {}] },
	}),
	"own width of nothing": card("width:0", LONG),
	"limited to nothing": card("max-width:0", LONG),
	"grows a lot in a row that it fills now": card(
		"width:400px;flex-grow:10",
		block(900),
		{ css: "main{display:flex}", page: { width: 400 } },
	),
	"in a wrapper that fits, in a row": card("", LONG, {
		css: "body{display:flex} main{width:270px}",
	}),
	"styles that change between two measurements": card("", LONG, {
		page: {
			steps: [
				{},
				{},
				{ change: `card.style.width = "250px"` },
				{},
				{ change: `card.style.maxWidth = "200px"` },
				{ change: `card.style.cssText = ""` },
				{ change: `main.style.width = "300px"` },
				{ change: `card.style.maxWidth = "50%"` },
				{ change: `main.style.cssText = "min-width:900px"` },
				{ change: `main.style.cssText = "display:flex"` },
				{ change: `main.style.cssText = ""; card.style.cssText = ""` },
				{ change: `document.documentElement.style.transition = "all 9s"` },
				{ change: `document.documentElement.style.transition = ""` },
				{ change: `card.style.cssText = "writing-mode:vertical-rl"` },
			],
		},
	}),
	"limits that change while the page stays as wide": card(
		"box-sizing:border-box;padding:0 40px",
		"x",
		{
			page: {
				width: 80,
				steps: [
					{},
					{},
					{ change: `main.style.maxWidth = "80px"` },
					{ change: `main.style.cssText = "min-width:80px"` },
					{ change: `main.style.cssText = ""; card.append(" words")` },
				],
			},
		},
	),
	"text fields that hide their overflow": card(
		"",
		`<textarea class="scrolls" id="a" style="overflow:visible;width:100%;height:40px">${TEXT.repeat(20)}</textarea><select class="scrolls" id="s" size="3" style="overflow:visible">${"<option>words</option>".repeat(20)}</select><input class="scrolls" id="i" style="overflow:visible;width:40%" value="${TEXT.repeat(3)}">`,
		{ step: { before: scrollAll, settle: 60, change: "" } },
	),
	"margin that makes it wider": card("margin:0 -40px;max-width:30px", "x"),
	"padding that is wider than the limit": card(
		"box-sizing:border-box;padding:0 40px;max-width:30px",
		"x",
	),
	"padding in shares, own width in shares": card(
		"width:50%;padding:0 5%",
		LONG,
	),
	"zoomed smaller than a minimum": card("zoom:.5;max-width:900px", "x", {
		css: "main{min-width:500px}",
	}),
	"own width, broken over a number of columns": card("width:90px", LONG, {
		css: "main{columns:3}",
	}),
	"own width, broken over columns with a width": card("width:90px", LONG, {
		css: "main{columns:120px}",
	}),
	// These lose their position only when long text beside them makes the page wide.
	"scrolled frame beside long text": card(
		"",
		`${LONG}<iframe class="frame" id="f" style="width:100%;height:60px"></iframe>`,
		{
			step: {
				before: `${scrollAll} document.querySelector("#f").contentDocument.scrollingElement.scrollTo(0,90)`,
				settle: 60,
			},
		},
	),
	"scrolled text fields beside long text": card(
		"",
		`${LONG}<textarea class="scrolls" id="a" style="width:100%;height:40px">${TEXT.repeat(9)}</textarea><input class="scrolls" id="i" style="width:50%" value="${TEXT.repeat(3)}">`,
		{ step: { before: scrollAll, settle: 60 } },
	),
	"turned a quarter by its own style": card("rotate:90deg;height:80px", LONG),
	"on a path": card("offset-path:path('M0,0 L0,90');height:80px", LONG, {
		page: { needsTest: true },
	}),
	"scaled to nothing by its own style": card("scale:0 1", LONG),
	"share of a page of as many pixels": card("width:100%", LONG, {
		page: { width: 100 },
	}),
	"in a wrapper with a width, in a row": card("", LONG, {
		css: "main{display:flex} #wrap{width:270px}",
		body: `<main><div id="wrap"><div id="card">${LONG}</div></div></main>`,
	}),
	"spread over a page, in a box with a width": card("", "x", {
		css: "#mid{width:300px} main{position:absolute;left:0;right:0}",
		body: `<div id="mid"><main><div id="card">x</div></main></div>`,
	}),
	"half of a float": card("width:50%", "x", { css: "main{float:left}" }),
	"vertical text, half of it": card("width:50%", LONG, {
		css: "main{writing-mode:vertical-rl;height:100px}",
	}),
	"vertical text with a height": card(
		"writing-mode:vertical-rl;height:100px",
		LONG,
	),
	"grows in a row that it fills now": card(
		"width:400px;flex-grow:1",
		block(900),
		{
			css: "main{display:flex}",
			page: { width: 400 },
		},
	),
	"shrunk from its basis to its width": card(
		"width:400px;flex-basis:600px",
		LONG,
		{ css: "main{display:flex}", page: { width: 400 } },
	),
	"padding as wide as its parent may be": card(
		"box-sizing:border-box;padding:0 40px",
		"x",
		{ css: "main{max-width:80px}" },
	),
	"sideways text in vertical text": card(
		"writing-mode:horizontal-tb;width:100%;height:100px;overflow:auto",
		block(300),
		{
			css: "body{height:300px} main{writing-mode:vertical-lr;min-height:80px;padding:5px}",
			page: { width: 60 },
		},
	),
	"own width, in a container query far around it": card("", LONG, {
		css: "body{container-type:inline-size} main{width:270px} @container(min-width:2000px){main{width:auto}}",
		body: `<div><div><main><div id="card">${LONG}</div></main></div></div>`,
	}),
	// The page starts it again long after the measurement, and has to hear its end.
	"an ended animation that the page starts again": card(
		"",
		`<div id="query"><p id="stays">b</p></div>${block(120)}`,
		{
			css: `#query{container-type:inline-size}
				@container (min-width:300px){#stays{animation:fade .05s forwards}}`,
			page: {
				steps: [
					{},
					{
						before: `setTimeout(() => {
							const { style } = document.querySelector("#stays");
							style.animation = "none"; document.body.offsetWidth; style.animation = "";
						}, 200)`,
						settle: 500,
					},
				],
			},
		},
	),
	"an element and its marker at different times": card(
		"",
		`<div id="query"><p id="runs">b</p></div>${block(120)}`,
		{
			css: `#query{container-type:inline-size}
				@container (min-width:300px){
					#runs{animation:fade 60s} #runs::before{content:"x";animation:fade 60s} #runs::after{content:"y";animation:fade 60s}
				}`,
			setup: `document.getAnimations().forEach((animation, index) => { animation.currentTime = 5000 * (index + 1); });`,
		},
	),
	"followed in a scaled drawing": card("", "", {
		body: `<svg style="display:block;width:100%" viewBox="0 0 100 40"><foreignObject width="80" height="30"><div id="card" style="width:50px">x</div></foreignObject></svg>`,
	}),
	...Object.fromEntries(
		Object.entries({
			img: `<img id="card" alt="" width="300" height="20" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='300' height='20'/%3E">`,
			"img without a size": `<img id="card" alt="" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='300' height='20'/%3E">`,
			canvas: '<canvas id="card" width="900" height="100"></canvas>',
			iframe: '<iframe id="card"></iframe>',
			video: '<video id="card" controls></video>',
			button: '<button id="card">some words on it</button>',
			"wide button": `<button id="card">${TEXT.repeat(3)}</button>`,
			input: '<input id="card" value="words">',
			textarea: '<textarea id="card">words</textarea>',
			select: '<select id="card"><option>words</select>',
			fieldset: `<fieldset id="card"><legend>x</legend>${TEXT}</fieldset>`,
			legend: `<fieldset><legend id="card">some words</legend></fieldset>`,
			details: `<details open><summary>s</summary><div id="card">x</div></details>`,
			"card in a button": `<button style="display:block"><div id="card">words</div></button>`,
			"card in a legend": `<fieldset><legend style="display:block"><div id="card">words</div></legend></fieldset>`,
			"list item": `<ul><li id="card">words</li></ul>`,
			hr: '<hr id="card">',
			svg: '<svg id="card" viewBox="0 0 10 4"></svg>',
			"svg with a size": '<svg id="card" width="120" height="30"></svg>',
			progress: '<progress id="card"></progress>',
			dialog: '<dialog id="card" open>words</dialog>',
		}).flatMap(([name, body]) => [
			[`follows ${name}`, card("display:block", "", { body })],
			[
				`follows ${name}, limited to a share`,
				card("display:block;max-width:30%", "", { body }),
			],
		]),
	),
	"scaled parent with a width": card("", LONG, {
		css: "main{scale:1.5;width:250px}",
	}),
	"body with a transition": card("", LONG, {
		css: `body{transition:all ${JUMP}}`,
		page: { target: null },
	}),
	"padding in shares": card("padding:5%", LONG),
	"padding in shares, own width": card("padding:5%;width:300px", LONG),
	"margins in shares": card("margin:0 10%", LONG),
	"turned a quarter": card("transform:rotate(90deg);height:80px", LONG),
	"turned a little": card("transform:rotate(10deg)", LONG),
	"scaled page": card("", LONG, { css: "html{transform:scale(1.5)}" }),
	"zoomed element": card("zoom:1.5", LONG),
	"zoomed element with a limit": card("zoom:1.5;max-width:200px", LONG),
	"zoomed element with its own width": card("zoom:1.5;width:200px", LONG),
	"zoomed page": card("", LONG, { css: "html{zoom:1.3}" }),
	"zoomed parent with a width": card("", LONG, {
		css: "main{zoom:.8;width:333px}",
	}),
	"vertical text": card("writing-mode:vertical-rl", LONG),
	"size container": card("container-type:inline-size;height:80px", "pay"),
	"size container with its own width": card(
		"container-type:inline-size;width:300px",
		"pay",
	),
	"important width": card("width:80%!important", LONG),
	"important limit": card("max-width:260px!important", LONG),
	"important page width": card("", LONG, {
		css: "html{width:90%!important;min-width:300px!important}",
	}),
	"important styles in the attribute": card("", LONG, {
		body: `<div id="card" style="width:70%!important;min-width:40px!important">${LONG}</div>`,
	}),
	"transition on the width, running": card(
		"width:100px;transition:width 20s",
		LONG,
		{ step: { before: `card.style.width = "400px"`, settle: 60 } },
	),
	"transition on the width, started by the change": card(
		"width:100px;transition:width 20s",
		LONG,
		{ change: `card.style.width = "400px"` },
	),
	"transition on the page": card("", LONG, {
		css: "html{transition:all 10s}",
	}),
	"animated width": card("animation:widen 60s infinite", LONG, {
		css: "@keyframes widen{from{width:100px}to{width:500px}}",
	}),
	"animated limit": card("animation:widen 60s infinite", LONG, {
		css: "@keyframes widen{from{max-width:100px}to{max-width:500px}}",
	}),
	"shape in SVG": card("", "", {
		body: `<svg width="200" height="90"><rect id="card" width="60" height="20"/></svg>`,
	}),
	"group in SVG": card("", "", {
		body: `<svg width="200" height="90"><g id="card"><rect width="60" height="20"/></g></svg>`,
	}),
	"SVG that fills the page": card("", "", {
		body: `<svg id="card" viewBox="0 0 100 50"><rect width="60" height="20"/></svg>`,
	}),
	"no doctype": card("", LONG, { wrap: { quirks: true } }),
	"no doctype, following the page": card("", LONG, {
		wrap: { quirks: true },
		page: { target: null },
	}),
	"strict policy": card("width:60%", LONG, {
		wrap: { csp: true },
		change: `card.style.setProperty("max-width","333px","important")`,
	}),
	"slotted element": card("width:80%", LONG, {
		body: `<div id="host"><div id="card">${LONG}</div></div>`,
		setup: `document.querySelector("#host").attachShadow({mode:"open"}).innerHTML = '<div style="width:310px"><slot></slot></div>';`,
	}),
	"scrolled areas": card(
		"",
		`${area("a")}${area("b", "width:200px")}${area("c", "max-width:300px")}<div class="scrolls" id="d" style="overflow:auto">${block(1500)}</div>${LONG}`,
		{ step: { before: scrollAll, settle: 60 } },
	),
	"scrolled areas the page has not heard of": card(
		"",
		`${area("a")}${area("b", "width:200px")}<div class="scrolls" id="d" style="overflow:auto">${block(1500)}</div>${LONG}`,
		{ step: { before: scrollAll } },
	),
	"scrolled areas around the element": card("width:100px", "x", {
		body: `<main>${area("a")}<div id="card">x</div><div class="scrolls" id="d" style="overflow:auto">${block(1500)}</div></main>`,
		step: { before: scrollAll, settle: 60 },
	}),
	"scrolled area behind a fixed width": card("width:400px", area("a"), {
		step: { before: scrollAll, settle: 60 },
	}),
	"scrolled area in a shadow root": card(
		"",
		`<div class="shadow" id="host"></div><div class="deep-shadow" id="deep"></div>`,
		{ step: { before: scrollAll, settle: 60 } },
	),
	"scrolled frame": card(
		"",
		`<iframe class="frame" id="f" style="width:100%;height:60px"></iframe>`,
		{
			step: {
				before: `${scrollAll} document.querySelector("#f").contentDocument.scrollingElement.scrollTo(0,90)`,
				settle: 60,
			},
		},
	),
	"scrolled frame in a frame": card(
		"",
		`<iframe class="frame" id="f" style="width:100%;height:90px"></iframe>`,
		{
			setup: `{ const outer = document.querySelector("#f").contentDocument; const inner = outer.createElement("iframe"); inner.style.width = "100%"; outer.body.prepend(inner); inner.contentDocument.body.innerHTML = scroller("innermost"); }`,
			step: { before: scrollAll, settle: 60 },
		},
	),
	"scrolled page": card("", LONG.repeat(12), {
		step: { before: "scrollTo(0, 150)", settle: 60 },
	}),
	"scrolled page, following the page": card("", LONG.repeat(12), {
		page: { target: null },
		step: { before: "scrollTo(0, 150)", settle: 60 },
	}),
	"scrolled page without a doctype": card("", LONG.repeat(12), {
		wrap: { quirks: true },
		step: { before: "scrollTo(0, 150)", settle: 60 },
	}),
	"scrolled right to left": card(
		"",
		`<div class="scrolls" id="d" style="overflow:auto;direction:rtl">${block(1500)}</div>`,
		{
			step: {
				before: `document.querySelector("#d").scrollTo(-130, 0)`,
				settle: 60,
			},
		},
	),
	"scrolled smoothly": card("", area("a", "scroll-behavior:smooth"), {
		step: { before: scrollAll, settle: 60 },
	}),
	"scrolled to a fraction": card("", area("a", "zoom:1.3"), {
		step: {
			before: `document.querySelector("#a").scrollTo(0, 20.6)`,
			settle: 60,
		},
	}),
	"scrolls again after the measurement": card(
		"",
		`${area("a")}<div class="scrolls" id="d" style="overflow:auto">${block(1500)}</div>${LONG}`,
		{
			step: {
				before: scrollAll,
				settle: 60,
				after: `for (const e of document.querySelectorAll(".scrolls")) e.scrollTo({left:30,top:12,behavior:"instant"})`,
			},
		},
	),
	"scroll position in an area that was hidden": card("", area("a"), {
		step: {
			before: `${scrollAll} document.querySelector("#a").style.display = "none"; document.body.offsetWidth; document.querySelector("#a").style.display = ""`,
		},
	}),
	"text fields that are scrolled": card(
		"",
		`<textarea class="scrolls" id="a" style="width:100%;height:40px">${TEXT.repeat(9)}</textarea><input id="i" style="width:50%" value="${TEXT.repeat(3)}">`,
		{
			setup: `document.querySelector("#i").focus(); document.querySelector("#i").setSelectionRange(60, 70);`,
			step: { before: scrollAll, settle: 60 },
		},
	),
	"replaces the content between two measurements": card("", block(300), {
		page: {
			steps: [
				{},
				{
					change: `card.innerHTML = '<div style="width:150px;height:9px"></div>'`,
				},
				{
					change: `card.innerHTML = '<div style="width:800px;height:9px"></div>'`,
				},
				{ change: `card.style.width = "240px"` },
				{ change: `card.style.width = ""` },
				{ change: `card.style.width = "240px"` },
			],
		},
	}),
	"a new element with the same name": card("", block(300), {
		page: {
			steps: [
				{},
				{
					change: `card.outerHTML = '<div id="card" style="width:200px;height:9px"></div>'`,
				},
				{
					change: `document.querySelector("#card").outerHTML = '<div id="card">${LONG}</div>'`,
				},
			],
		},
	}),
	// WebKit moves the outer area away and back by itself, and announces that.
	"scrolled area that moves back by itself": randomPage(1004, true),
}).map(([name, page]) => ({ ...page, name }));

/** What the boxes of a page of nested boxes take from, one group at a time. */
const BOX_STYLES = [
	["", "", "width:50%", "width:100%", "width:200px", "width:9em", "width:auto"],
	["", "", "", "height:100px", "height:50%", "max-height:90px"],
	["", "", "", "min-width:50px", "min-width:300px", "min-width:20%"],
	["", "", "", "max-width:60%", "max-width:150px", "max-width:400px"],
	["", "", "", "padding:5px", "padding:0 5%", "margin:0 5%", "margin:0 -20px"],
	["", "", "", "overflow:auto", "box-sizing:border-box", "border:3px solid"],
	[
		"",
		"",
		"display:flex",
		"display:flex;flex-direction:column",
		"display:grid",
		"display:table",
		"display:inline-block",
		"display:list-item",
		"display:contents",
	],
	[
		"",
		"",
		"",
		"writing-mode:vertical-rl",
		"writing-mode:horizontal-tb",
		"position:absolute;left:0;right:0",
		"position:relative",
		"float:left",
		"columns:2",
		"columns:90px",
		"aspect-ratio:2",
		"container-type:inline-size",
		"content-visibility:auto",
		"content-visibility:hidden",
		"transform:rotate(90deg)",
		"rotate:90deg",
		"scale:1.5",
		"zoom:1.3",
		"flex:1",
		"flex-basis:120px",
		"flex-shrink:0",
	],
];

/**
 * The page of this seed with nothing but nested boxes, each with a few styles. What
 * a version concludes about a width has to survive every one of them, and here no
 * other content hides the result.
 */
export function boxPage(seed) {
	const r = rng(seed * 6271 + 5);
	const style = () => BOX_STYLES.map((group) => r.pick(group)).join(";");
	const content = r.pick(["x", "some words", LONG, block(300), block(900)]);
	const query = r.chance(0.2)
		? `@container (min-width:${r.pick([250, 1000])}px){${r.pick(["main", "#card"])}{width:${r.pick(["auto", "80%", "130px"])}}}`
		: "";
	let css = `body{${style()}} #mid{${style()}} main{${style()}} #card{${style()}} ${query}`;
	// Chromium hangs on some tables in columns on a very wide page, for the baseline too.
	if (css.includes("display:table")) css = css.replaceAll("columns:90px", "");
	return {
		...card("", "", {
			css,
			body: `<div id="mid"><main><div id="card">${content}</div></main></div>`,
			page: { width: r.pick([60, 300, 400, 700]) },
		}),
		name: `box ${seed}`,
	};
}

/** Animations in a container query: at a threshold on each side of each width. */
for (const [where, target] of [
	["the page", null],
	["the element", "#card"],
])
	for (const [query, style] of [
		["min-width:300px", ""],
		["max-width:299px", ""],
		["min-width:300px) and (max-width:900px", ""],
		["min-width:900px", ""],
		["min-width:300px", "width:350px"],
		["min-width:10px", ""],
	])
		EDGE_PAGES.push({
			name: `animations when ${query}, ${style || "no width"}, following ${where}`,
			...card(
				style,
				`<div id="query"><p id="once">a</p><p id="stays">b</p><p id="runs">c</p><p id="runs2">c</p><p id="moves">d</p><p id="moved">d</p><p id="idle">e</p><div id="unit"></div>${area("a")}</div>${block(120)}`,
				{
					css: `#query{container-type:inline-size;min-height:20px}
					@container (${query}){
						#once{animation:fade .05s} #stays{animation:fade .05s forwards}
						#runs{animation:fade 60s infinite,slide 90s infinite} #runs::after{content:"x";animation:slide 70s infinite}
						#runs2{animation:fade 60s 3} #idle{animation:fade 60s -7s paused}
						#moves{opacity:.4} #moved{translate:9px;opacity:.7} #a{height:33px}
					}
					#moves{transition:opacity 40s} #moved{transition:translate .04s,opacity .05s}
					#unit{height:9px;width:50cqw;transition:width ${JUMP}}`,
					page: { target },
					step: {
						before: scrollAll,
						settle: 60,
						change: `document.querySelector("#query").append("!")`,
					},
				},
			),
		});
