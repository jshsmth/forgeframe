/**
 * Pages for timing. The window is as wide as `autoResize` makes it: the content's
 * width, rounded up. `width` styles the followed element, or the body when the
 * page itself is followed.
 */
const ROW = (index) =>
	`<div class="row"><span>Item ${index}</span> <b>some words of text ${index % 7}</b><p>and more</p></div>`;
const rows = (elements) =>
	Array.from({ length: Math.round(elements / 4) }, (_, i) => ROW(i)).join("");

const page = (name, target, content, { css = "", setup = "", width } = {}) => ({
	name,
	target,
	setup,
	html: `<!doctype html><style>body{margin:0;font:16px/20px sans-serif}@keyframes fade{from{opacity:.2}}
		${width ? (target === "element" ? `#card{width:${width}}` : `body{width:${width}}`) : ""} ${css}</style>
		<main><div id="card">${content}<i id="note">x</i></div></main>`,
});

const deep = (depth) =>
	`${'<div><b class="side">a few words</b>'.repeat(depth)}${"</div>".repeat(depth)}`;
const scrolled = (count) =>
	`<div class="area"><p>${"words that scroll ".repeat(12)}</p></div>`.repeat(
		count,
	);

export const WORKLOADS = [
	...["element", "root"].flatMap((target) => [
		page("small, 20 elements, natural", target, rows(20)),
		page("small, 20 elements, fixed", target, rows(20), { width: "350px" }),
		...[500, 2000, 8000].flatMap((count) => [
			page(`${count} elements, natural`, target, rows(count)),
			page(`${count} elements, fixed`, target, rows(count), {
				width: "350px",
			}),
		]),
		page("deep tree of 400 levels", target, deep(400)),
		page("400 scrolled areas", target, scrolled(400), {
			css: ".area{height:40px;overflow:auto;max-width:200px}",
			setup:
				"for (const area of document.querySelectorAll('.area')) area.scrollTop = 30;",
		}),
		page(
			"1000 running animations",
			target,
			'<p class="runs">words</p>'.repeat(1000),
			{ css: ".runs{animation:fade 60s infinite}" },
		),
		page(
			"1000 animations in a container query",
			target,
			`<div id="query">${'<p class="runs">words</p>'.repeat(1000)}</div><div style="width:350px;height:9px"></div>`,
			{
				css: "#query{container-type:inline-size}@container(min-width:300px){.runs{animation:fade 60s infinite}}",
			},
		),
		page(
			"200 shadow roots and 20 frames",
			target,
			`${'<div class="host"></div>'.repeat(200)}${'<iframe style="width:100%;height:40px;border:0"></iframe>'.repeat(20)}`,
			{
				setup: `for (const host of document.querySelectorAll('.host')) host.attachShadow({ mode: 'open' }).innerHTML = ${JSON.stringify(rows(8))};
				for (const frame of document.querySelectorAll('iframe')) frame.contentDocument.body.innerHTML = ${JSON.stringify(rows(20))};`,
			},
		),
	]),
	page("2000 elements, centered by a flex box", "element", rows(2000), {
		css: "main{display:flex;justify-content:center}",
	}),
	page("20 elements, centered by a flex box", "element", rows(20), {
		css: "main{display:flex;justify-content:center}",
	}),
	page("2000 elements, natural, limited to 200px", "element", rows(2000), {
		css: "#card{max-width:200px}",
	}),
];
