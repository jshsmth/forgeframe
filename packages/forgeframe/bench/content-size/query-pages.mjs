/**
 * Pages from a review, about what a width leaves behind that is there for a moment:
 * animations that a container query starts again, layouts that a browser keeps, and
 * pages that change what the browser offers.
 */
import { rng } from "../rng.mjs";
import { area, block, card, LONG, TEXT } from "./pages.mjs";

/** Three measurements, then other content, then one more. */
const STEPS = [{}, {}, {}, { change: 'card.append(" more")' }, {}];
const CONTAINER = "body{container-type:inline-size} p{margin:0}";
const inContainer = (css, content = '<b id="p">word</b>text', page = {}) =>
	card("", content, {
		css: `${CONTAINER} #p{display:inline-block} ${css}`,
		page: { steps: STEPS, ...page },
	});

/** An animated element behind a query, in a shadow root that a script can or cannot see. */
const inShadow = (mode, css) =>
	card("", `<div></div>${block(350)}`, {
		setup: `card.firstElementChild.attachShadow({mode:"${mode}"}).innerHTML = \`<style>
			#q{container-type:inline-size} p{margin:0} @keyframes tall{from{height:10px}to{height:400px}} ${css}
			</style><div id="q"><p>b</p></div>\`;`,
		page: { steps: STEPS },
	});

/** A width in a shadow root that follows a container around it. */
const inSlots = (section, table, query) => ({
	...inContainer(
		`#section{${section}} #table{${table}} @container(max-width:200px){${query}}`,
		'<section id="section"><div id="table"><div id="host">ab</div></div></section>',
	),
	setup: `document.querySelector("#host").attachShadow({mode:"closed"}).innerHTML =
		'<div style="overflow:auto;height:40px"><slot></slot><p style="width:clamp(30px,20cqw,300px)">x</p></div>';`,
});

/** What analytics scripts do in a browser without this memory. */
const POLYFILL = "performance.memory ??= { usedJSHeapSize: 0 };";
const scrolledSteps = (names) =>
	STEPS.map((step) => ({
		before: `for (const id of ${JSON.stringify(names)}) document.getElementById(id).scrollTo({left:0,top:20,behavior:"instant"});`,
		settle: 60,
		...step,
	}));
const OPTIONS = "<option>words</option>".repeat(20);

export const QUERY_PAGES = Object.entries({
	"ended entrance, hidden in a narrow page": inContainer(
		"@keyframes wide{from{width:0}} #p{width:200px;animation:wide .05s} @container(max-width:400px){#p{display:none}}",
	),
	"ended entrance, the page is the container": inContainer(
		"html{container-type:inline-size} @keyframes wide{from{width:0}} #p{width:200px;animation:wide .05s} @container(max-width:400px){#p{display:none}}",
	),
	"ended entrance, the page itself": inContainer(
		"@keyframes wide{from{width:0}} #p{width:200px;animation:wide .05s} @container(max-width:400px){#p{display:none}}",
		undefined,
		{ target: null },
	),
	"ended entrance without a query": card("", '<b id="p">word</b>', {
		css: "@keyframes wide{from{width:0}} #p{display:inline-block;width:200px;animation:wide .05s}",
		page: { steps: STEPS },
	}),
	"starting style after a narrow page": inContainer(
		"#p{width:200px;transition:width .05s} @starting-style{#p{width:0}} @container(max-width:400px){#p{display:none}}",
	),
	"ended animation of a height in a query": card(
		"",
		`<div id="q"><p>b</p></div>${block(350)}`,
		{
			css: "#q{container-type:inline-size} p{margin:0} @keyframes low{from{height:200px}to{height:20px}} @container(min-width:300px){p{animation:low .05s}}",
			page: { steps: STEPS },
		},
	),
	"transition that jumps at its start, in a narrow page": inContainer(
		"#p{height:20px;transition:height 1s steps(2,start)} @container(max-width:400px){#p{height:120px}}",
	),
	"transition of a share of a container that jumps": inContainer(
		"#p{width:20cqw;transition:width 1s steps(2,start)}",
	),
	"becomes fixed after an animation in a narrow query": card("", TEXT, {
		css: `${CONTAINER} @keyframes wide{from{width:100px}to{width:300px}} @container(max-width:500px){#card{animation:wide .05s}}`,
		page: {
			width: 400,
			steps: [{}, {}, { change: 'card.style.width = "300px"' }, {}, {}],
		},
	}),
	...Object.fromEntries(
		["open", "closed"].flatMap((mode) => [
			[
				`running animation in a query in a shadow root, ${mode}`,
				inShadow(
					mode,
					"@container(min-width:300px){p{animation:tall 9s steps(3) -4s}}",
				),
			],
			[
				`ended entrance in a query in a shadow root, ${mode}`,
				inShadow(
					mode,
					"p{animation:tall .05s} @container(max-width:300px){p{display:none}}",
				),
			],
		]),
	),
	...Object.fromEntries(
		[200, 2000].flatMap((at) =>
			["max", "min"].map((side) => [
				`follows, then fixed, fade when ${side} ${at}`,
				card("", LONG, {
					css: `${CONTAINER} #p{opacity:.9;transition:opacity .05s,translate .05s} @container(${side}-width:${at}px){#p{opacity:.3;translate:9px}}`,
					body: `<p id="p">p</p><main id="main"><div id="card">${LONG}</div></main>`,
					page: {
						steps: [
							{},
							{},
							{},
							{ change: 'card.style.width = "300px"' },
							{},
							{},
						],
					},
				}),
			]),
		),
	),
	"table in slots, section rebuilt": inSlots(
		"width:fit-content",
		"display:table",
		"#section{display:none}",
	),
	"table in slots, parent rebuilt": inSlots(
		"justify-self:center",
		"display:table",
		"main{display:flex}",
	),
	"table in slots, inline section": inSlots(
		"display:inline-block",
		"display:table",
		"main{display:grid}",
	),
	...Object.fromEntries(
		["flex", "inline-flex", "inline-block", "table", "grid"].flatMap(
			(display) =>
				[
					"#p{padding:0 clamp(5px,4cqw,60px)}",
					"@container(min-width:300px){#p{padding:0 20px}}",
				].map((css, index) => [
					`share as padding in ${display}, container ${index ? "query" : "unit"}`,
					inContainer(
						`${css} #p{display:block}`,
						`<div style="display:${display}"><div><div style="padding:0 5%">ab<p id="p">some words</p></div></div></div>`,
					),
				]),
		),
	),
	"text fields in a page that made up the memory": card(
		"",
		`<textarea id="a" style="width:100%;height:40px">${TEXT.repeat(20)}</textarea><select id="s" size="3" style="overflow:visible">${OPTIONS}</select>${area("b")}`,
		{ setup: POLYFILL, page: { steps: scrolledSteps(["a", "s", "b"]) } },
	),
	"line of text in a page that made up the memory": card(
		"",
		'<input id="i" style="width:100%">',
		{
			setup: `${POLYFILL} document.querySelector("#i").value = "words ".repeat(90);`,
			page: {
				steps: STEPS.map((step) => ({
					before: 'document.querySelector("#i").scrollLeft = 40;',
					...step,
				})),
			},
		},
	),
	"list in a page that made up the memory": card(
		"",
		`<select id="s" size="3" style="overflow:visible;width:100%">${OPTIONS}</select>${LONG}`,
		{
			css: `${CONTAINER} @container(max-width:300px){#s{display:none}}`,
			setup: POLYFILL,
			page: { steps: scrolledSteps(["s"]) },
		},
	),
	"page that adds to every object": card("", LONG, {
		setup: 'Object.prototype.padding = "30px";',
	}),
	"area in a narrow page only": card(
		"",
		`<div style="overflow:auto;max-height:70px"><p>${TEXT}</p></div>`,
		{
			css: "@keyframes in{from{padding-left:0}to{padding-left:200px}} p{animation:in linear both;animation-timeline:scroll(nearest)}",
			page: { steps: STEPS },
		},
	),
}).map(([name, page]) => ({ ...page, name }));

const DISPLAYS = [
	"block",
	"table",
	"table-cell",
	"grid",
	"grid;grid-template-columns:auto 1fr",
	"flex",
	"flex;flex-direction:column",
	"flex;flex-wrap:wrap",
	"inline-block",
	"inline-flex",
	"inline-grid",
	"flow-root",
	"inline",
];
/** Styles that follow a container, within limits. */
const UNITS = [
	"width:clamp(30px,20cqw,300px)",
	"width:min(200px,50cqw)",
	"width:max(120px,9cqw)",
	"padding:0 clamp(5px,4cqw,60px)",
	"font-size:clamp(10px,3cqw,30px)",
	"min-width:min(50cqw,250px)",
	"max-width:clamp(80px,60cqi,280px)",
	"margin-left:min(3cqw,40px)",
	"gap:clamp(4px,2cqw,25px)",
	"flex:0 1 min(40cqw,260px)",
	"height:clamp(20px,5cqw,90px)",
	"text-indent:min(10cqw,40px)",
	"letter-spacing:min(.1cqw,2px)",
];
const OTHERS = [
	"",
	"justify-self:center",
	"position:absolute",
	"float:left",
	"overflow:auto",
	"padding:0 5%",
	"width:50%",
	"max-width:80%",
	"min-width:60%",
	"contain:layout",
	"contain:paint",
	"width:fit-content",
	"white-space:nowrap",
	"writing-mode:vertical-rl",
	"aspect-ratio:2",
	"container-type:inline-size;width:180px",
];

/** Boxes in a container, with its units and queries, and nothing that moves. */
export function queryPage(seed) {
	const r = rng(seed * 3571 + 17);
	const ids = ["a", "b", "c", "d"];
	const text = () =>
		r.pick(["ab", "some words", TEXT, block(130), block(240), "x<br>y"]);
	const rules = ids.map(
		(id) =>
			`#${id}{display:${r.pick(DISPLAYS)};${r.chance(0.45) ? r.pick(UNITS) : ""};${r.pick(OTHERS)}}`,
	);
	const query = () => {
		const style = r.pick([
			"display:none",
			`display:${r.pick(DISPLAYS)}`,
			r.pick(UNITS),
			`width:${r.pick([60, 140, 260])}px`,
			`font-size:${r.pick([9, 21])}px`,
			r.pick(OTHERS),
		]);
		return `@container(${r.pick(["min", "max"])}-width:${r.pick([60, 200, 300, 450, 600, 800])}px){#${r.pick(ids)}{${style}!important}}`;
	};
	for (let count = r.int(3); count > 0; count--) rules.push(query());
	const content = r.pick([
		`<div id="a">${text()}<div id="b">${text()}</div></div><div id="c">${text()}<div id="d">${text()}</div></div>`,
		`<div id="a"><div id="b"><div id="c"><div id="d">${text()}</div>${text()}</div></div></div>`,
		`<div id="a">${text()} <div id="b">${text()}</div> <div id="c">${text()}</div> <div id="d">${text()}</div></div>`,
	]);
	const one = `document.querySelector("#${r.pick(ids)}")`;
	const change = r.pick([
		'card.append(" more")',
		`${one}.style.display = "block"`,
		'card.style.width = "300px"',
		`${one}.style.cssText = "${r.pick(UNITS)}"`,
	]);
	return {
		...card("", content, {
			css: `${CONTAINER} ${rules.join("\n")}`,
			page: {
				width: r.pick([250, 480, 700]),
				steps: [
					{},
					{},
					{ change },
					{},
					{ resize: r.pick([250, 500, 800]) },
					{},
				],
			},
		}),
		name: `query ${seed}`,
	};
}
