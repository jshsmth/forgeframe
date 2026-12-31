/** Pages that a review came up with, and pages whose styles change. */
import { rng } from "../rng.mjs";
import { area, block, card, LONG, TEXT } from "./pages.mjs";

const WIDE_BLOCK = block(300);
/** Replaces a text that fills the page by something as wide that cannot shrink. */
const WIDE = `document.querySelector("#side").innerHTML = ${JSON.stringify(WIDE_BLOCK)}`;

export const REVIEW_PAGES = Object.entries({
	// Proof "fixed": a box beside a float from outside its parent gives way to it.
	"float appears that takes room only in no room": card(
		"overflow:hidden",
		block(120),
		{
			css: "main{width:400px} #f{float:left;height:20px;width:max(0px,300px - 100%)}",
			body: `<div id="f" style="display:none"></div><main id="main"><div id="card">${block(120)}</div></main>`,
			page: {
				steps: [
					{},
					{},
					{ change: `document.querySelector("#f").style.display=""` },
					{},
				],
			},
		},
	),
	"a floated picture appears, text ends below it, then a clipped card in a box with a width":
		card("overflow:hidden", "words", {
			css: "main{width:400px} #f{float:left;width:100px;height:30px} p{margin:0}",
			body: `<div id="f" style="display:none"></div><p>${TEXT.repeat(4)}</p><main id="main"><div id="card">words</div></main>`,
			page: {
				steps: [
					{},
					{},
					{ change: `document.querySelector("#f").style.display=""` },
					{},
				],
			},
		}),
	"same with a flex card": card("display:flex", "words", {
		css: "main{width:400px} #f{float:left;width:100px;height:30px} p{margin:0}",
		body: `<div id="f" style="display:none"></div><p>${TEXT.repeat(4)}</p><main id="main"><div id="card">words</div></main>`,
		page: {
			steps: [
				{},
				{},
				{ change: `document.querySelector("#f").style.display=""` },
				{},
			],
		},
	}),
	"wide borders, then the parent gets a limit": card(
		"border:solid;border-width:0 60px",
		"x",
		{
			page: {
				width: 120,
				steps: [{}, {}, { change: `main.style.maxWidth="120px"` }, {}],
			},
		},
	),
	"minimum and borders, then the parent gets a limit": card(
		"min-width:60px;border:solid;border-width:0 20px",
		"some words here",
		{
			page: {
				width: 100,
				steps: [{}, {}, { change: `main.style.maxWidth="100px"` }, {}],
			},
		},
	),
	// Scroll events.
	"area that keeps its place, moved away and back": card(
		"",
		`${area("a", "width:200px")}${LONG}`,
		{
			page: {
				steps: [
					{ change: `a.scrollTop=35`, settle: 60 },
					{ settle: 60 },
					{
						settle: 60,
						after: `a.scrollTop=9; void a.offsetTop; a.scrollTop=35`,
					},
					{ settle: 60, after: `a.scrollTop=9; a.scrollTop=35` },
				],
			},
		},
	),
	"area that keeps its place, a script sends a scroll event": card(
		"",
		`${area("a", "width:200px")}${LONG}`,
		{
			page: {
				steps: [
					{ change: `a.scrollTop=35`, settle: 60 },
					{ settle: 60 },
					{ settle: 60, after: `a.dispatchEvent(new Event("scroll"))` },
				],
			},
		},
	),
	"page that keeps its place, a script sends a scroll event": card(
		"",
		block(300, 2000),
		{
			page: {
				steps: [
					{ change: `scrollTo(0,150)`, settle: 60 },
					{ settle: 60 },
					{ settle: 60, after: `document.dispatchEvent(new Event("scroll"))` },
					{ settle: 60, after: `window.dispatchEvent(new Event("scroll"))` },
				],
			},
		},
	),
	"following the page, a script sends a scroll event": card(
		"",
		block(300, 2000),
		{
			page: {
				target: null,
				steps: [
					{ change: `scrollTo(0,150)`, settle: 60 },
					{ settle: 60 },
					{ settle: 60, after: `document.dispatchEvent(new Event("scroll"))` },
				],
			},
		},
	),
	// Scroll positions in Chromium by style.
	"scrolled drawing in a frame": card(
		"",
		`<iframe id="f" style="border:0;width:100%;height:60px"></iframe>${LONG}`,
		{
			setup: `f.src = URL.createObjectURL(new Blob(['<svg xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto" viewBox="0 0 100 100"><circle r="50"/></svg>'], {type:"image/svg+xml"}));`,
			step: { before: `f.contentWindow.scrollTo(0,90)`, settle: 60 },
		},
	),
	"scrolled XML in a frame": card(
		"",
		`<iframe id="f" style="border:0;width:100%;height:60px"></iframe>${LONG}`,
		{
			setup: `f.src = URL.createObjectURL(new Blob(['<notes><note>${"words ".repeat(900)}</note></notes>'], {type:"text/xml"}));`,
			step: { before: `f.contentWindow.scrollTo(0,50)`, settle: 60 },
		},
	),
	"frame whose root is no html element": card(
		"",
		`<iframe id="f" style="border:0;width:100%;height:60px"></iframe>${LONG}`,
		{
			setup: `{ const d = f.contentDocument; d.open(); d.write("<!doctype html><p>"); d.close(); const root = d.createElement("article"); root.innerHTML = ${JSON.stringify(TEXT)}.repeat(20); d.replaceChild(root, d.documentElement); }`,
			step: { before: `f.contentWindow.scrollTo(0,50)`, settle: 60 },
		},
	),
	"hidden frame": card(
		"",
		`<iframe class="frame" id="f" style="display:none;width:100%;height:60px"></iframe>${LONG}`,
	),
	"clip and other pairs of overflow": card(
		"",
		`<div id="a" style="overflow:visible clip;height:20px;width:100%">${LONG}</div><div id="b" style="overflow:hidden visible;height:20px">${LONG}</div><fieldset id="c" style="overflow:auto;height:30px">${LONG}</fieldset><button id="d" style="overflow:auto;height:30px">${LONG}</button>`,
		{
			step: {
				before: `for (const e of [a,b,c,d]) e.scrollTo(5,15)`,
				settle: 60,
			},
		},
	),
	"body that scrolls by itself": card("", LONG.repeat(3), {
		css: "html{overflow:hidden} body{overflow:auto;height:90px}",
		step: { before: `document.body.scrollTo(0,50)`, settle: 60 },
	}),
	// State that the test leaves for the natural measurement.
	"height in a query, with a transition that jumps at its start": card(
		"",
		`<div id="q"><p id="p">b</p></div>${block(120)}`,
		{
			css: "#q{container-type:inline-size} #p{height:20px;transition:height 9s steps(2,start)} @container(min-width:800px){#p{height:100px}}",
			page: { steps: [{}, {}, {}] },
		},
	),
	"height in a query, animated": card(
		"",
		`<div id="q"><p id="p">b</p></div>${block(350)}`,
		{
			css: "#q{container-type:inline-size} @keyframes tall{from{height:10px}to{height:400px}} @container(min-width:300px){#p{animation:tall 9s linear}}",
			page: { steps: [{}, {}, {}] },
		},
	),
	"area with a scroll bar": card("", `${area("a", "height:60px")}`, {
		page: { steps: [{}, {}, {}] },
	}),
	"area with a scroll bar beside a block": card(
		"",
		`<div style="overflow:auto;height:60px"><div style="width:300px;height:20px"></div>${TEXT.repeat(2)}<br>a<br>b<br>c</div>`,
		{ page: { steps: [{}, {}, {}] } },
	),
	"area with a bar only when it is narrow": card(
		"",
		`<div style="overflow:auto;height:40px"><span>${TEXT.repeat(2)}</span></div>`,
		{ page: { steps: [{}, {}, {}] } },
	),
	"text area and list with bars": card(
		"",
		`<div id="a" style="overflow-y:auto;max-height:50px;display:inline-block">${"some words <br>".repeat(9)}</div>`,
		{ page: { steps: [{}, {}, {}] } },
	),
	"area with styled bars": card(
		"",
		`<div id="a" style="overflow-y:auto;height:40px"><span>${TEXT}</span></div>`,
		{
			css: "::-webkit-scrollbar{width:15px;height:15px;background:red}",
			page: { width: 300, steps: [{}, {}, {}] },
		},
	),
	"parent whose bar depends on the page": card("", block(60, 60), {
		css: "::-webkit-scrollbar{width:15px} #row{display:flex} main{width:270px;height:50%;overflow:auto} #text{flex:1;min-width:0;display:none}",
		body: `<div id="row"><div id="cell"><main id="main"><div id="card">${block(60, 60)}</div></main></div><div id="text">${TEXT.repeat(20)}</div></div>`,
		page: {
			steps: [
				{ change: `main.style.height="auto"` },
				{},
				{
					change: `main.style.height=""; document.querySelector("#text").style.display="block"`,
				},
				{},
			],
		},
	}),
	"justify-self on a block": card("justify-self:center", "some words", {
		css: "main{width:400px}",
		page: { steps: [{}, {}, {}] },
	}),
	"justify-self on a block that fills": card("justify-self:start", "word", {
		page: { steps: [{}, {}, {}] },
	}),
	"ratio of one": card("aspect-ratio:1;height:100px", "x", {
		page: { steps: [{}, {}, {}] },
	}),
	"one column": card("column-count:1;width:50%", LONG, {
		page: { steps: [{}, {}, {}] },
	}),
	"borders in the box, own width": card(
		"box-sizing:border-box;width:300px;border:20px solid;padding:7px",
		LONG,
		{ page: { steps: [{}, {}, {}] } },
	),
	"units of a container far around": card("width:40cqw", LONG, {
		css: "body{container-type:inline-size}",
		page: { steps: [{}, {}, {}] },
	}),
	"moves between two parents": card("", "some words", {
		css: "#two{width:300px}",
		body: `<main id="main" style="width:300px"><div id="card">some words</div></main><div id="two"></div><section id="three" style="display:flex;width:50%"></section>`,
		page: {
			width: 600,
			steps: [
				{},
				{},
				{ change: `two.append(card)` },
				{ change: `document.querySelector("#three").append(card)` },
				{ change: `two.append(card)` },
				{},
			],
		},
	}),
	"rules that change between two measurements": card("", LONG, {
		css: "main{width:300px}",
		page: {
			width: 300,
			steps: [
				{},
				{},
				{
					change: `document.styleSheets[0].insertRule("main{width:auto!important}", document.styleSheets[0].cssRules.length)`,
				},
				{},
				{
					change: `document.styleSheets[0].insertRule("main{width:100%!important;max-width:300px!important}", document.styleSheets[0].cssRules.length)`,
				},
				{},
				{ resize: 500 },
			],
		},
	}),
	"empty style attribute": card("width:50%", LONG, {
		body: `<main id="main"><div id="card" style="">${LONG}</div></main>`,
		page: { steps: [{}, {}, {}] },
	}),
	"minimum in shares with a transition": card(
		"min-width:50%;transition:all 9s",
		"x",
		{ page: { steps: [{}, {}, {}] } },
	),
	"item with a width and a transition in a row": card(
		"width:300px;transition:all 9s",
		LONG,
		{ css: "main{display:flex}", page: { steps: [{}, {}, {}] } },
	),
	"floated card's neighbour in the page": card("overflow:hidden", "words", {
		css: "#f{float:left;width:30%;height:40px}",
		body: `<main id="main"><div id="f"></div><div id="card">words</div></main>`,
		page: { steps: [{}, {}, {}, { resize: 400 }] },
	}),
	"no doctype, card in a box with a width": card("", LONG, {
		wrap: { quirks: true },
		css: "main{width:270px}",
		page: { steps: [{}, {}, {}] },
	}),
	"a drawing's text between tests": card("", "x", {
		css: "main{width:300px;zoom:1.0001}",
		page: { steps: [{}, {}, {}] },
	}),
	"picture in a float gets its size later, clipped card in a padded box": card(
		"overflow:hidden",
		LONG,
		{
			css: "main{width:300px} img{float:left} p{margin:0}",
			body: `<img id="pic" alt=""><p>${TEXT.repeat(3)}</p><main id="main"><div id="card">${LONG}</div></main>`,
			page: {
				steps: [
					{},
					{},
					// Loading takes a moment, which must not fall into a measurement.
					{
						after: `pic.src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='36'/%3E"`,
					},
					{ settle: 60 },
					{},
					{},
				],
			},
		},
	),
	"clipped box between the card and its parent with a width": card(
		"",
		"words",
		{
			css: "main{width:400px} section{overflow:hidden} #f{float:left;width:100px;height:30px} p{margin:0}",
			body: `<div id="f" style="display:none"></div><p>${TEXT.repeat(4)}</p><main id="main"><section><div id="card">words</div></section></main>`,
			page: {
				steps: [
					{},
					{},
					{ change: `document.querySelector("#f").style.display=""` },
					{},
				],
			},
		},
	),
	"padding of the parent counts": card(
		"min-width:50px;padding:0 5px;border:solid;border-width:0 10px",
		"some words",
		{
			page: {
				width: 80,
				steps: [{}, {}, { change: `main.style.maxWidth="80px"` }, {}],
			},
		},
	),
	"text gets shorter above it, beside a float": card(
		"overflow:hidden",
		"words",
		{
			css: "main{width:400px} #f{float:left;width:100px;height:30px} p{margin:0}",
			body: `<div id="f"></div><p id="text">${"one line<br>".repeat(3)}</p><main id="main"><div id="card">words</div></main>`,
			page: {
				steps: [
					{},
					{},
					{ change: `text.textContent=${JSON.stringify(TEXT.repeat(4))}` },
					{},
				],
			},
		},
	),
	"share of nothing with wide borders": card(
		"border:solid;border-width:0 60px",
		"x",
		{
			page: {
				width: 120,
				steps: [{}, {}, { change: `card.style.width="0%"` }, {}],
			},
		},
	),
	"a browser that does not know container-type, as Chrome 93 to 104": card(
		"",
		"words",
		{
			setup: `{ const { get } = StylePropertyMapReadOnly.prototype; StylePropertyMapReadOnly.prototype.get = function (name) { return get.call(this, name === "container-type" ? "not-a-property" : name); }; }`,
			page: { steps: [{}, {}, {}] },
		},
	),
	...Object.fromEntries(
		[
			["zoom", "min-width:90px", `card.style.zoom = "2"`],
			[
				"zoom of the parent",
				"",
				`main.style.cssText = "min-width:90px;zoom:2"`,
			],
			[
				"border",
				"border:solid;border-width:0 90px;border-style:none",
				`card.style.borderStyle = "solid"`,
			],
			[
				"border of its own box",
				"border-width:0 90px",
				`card.style.borderStyle = "solid"`,
			],
			["padding", "", `card.style.padding = "0 90px"`],
			["minimum", "", `card.style.minWidth = "180px"`],
			[
				"box of its minimum",
				"min-width:140px;padding:0 20px;box-sizing:border-box",
				`card.style.boxSizing = "content-box"`,
			],
			[
				"limit of the parent",
				"min-width:180px;max-width:900px",
				`main.style.maxWidth = "180px"`,
			],
			["font", "min-width:9em", `card.style.fontSize = "20px"`],
			["scale", "min-width:180px", `main.style.scale = "1 2"`],
		].map(([name, style, change]) => [
			`becomes as small as it can be by its ${name}`,
			card(style, LONG, {
				css: name === "limit of the parent" ? "" : "main{max-width:180px}",
				page: { width: 180, steps: [{}, {}, {}, { change }, {}] },
			}),
		]),
	),
	// The room beside this float is the same on every page.
	...Object.fromEntries(
		[
			"display:flex",
			"display:grid",
			"overflow:hidden",
			"overflow:clip",
			"contain:layout",
			"contain:paint",
			"content-visibility:auto",
			"align-content:center",
			"column-span:all",
			"-webkit-line-clamp:2",
			"line-clamp:2",
			"justify-self:start",
			"display:flow-root",
			"display:block",
		].map((style) => [
			`beside a float that leaves the same room on every page, ${style}`,
			card(style, "x", {
				css: "main{min-width:100px;max-width:300px} #f{float:left;height:20px;width:calc(100% - 100px)}",
				body: `<main id="main"><div id="f" style="display:none"></div><div id="card">x</div></main>`,
				page: {
					width: 100,
					steps: [
						{},
						{},
						{},
						{ change: `document.querySelector("#f").style.display = ""` },
						{},
					],
				},
			}),
		]),
	),
	// The width starts or stops to follow the page, at a moment when it stays 300px.
	...Object.fromEntries(
		[
			// A new style.
			["style of main: float:left", { card: "x" }],
			["style of main: position:absolute", { card: "x" }],
			["style of main: display:inline-block", { card: "x" }],
			["style of main: display:table", { card: "x" }],
			["style of body: display:flex", { card: "x" }],
			["style of main: width:max-content;max-width:300px", {}],
			["style of main: min-width:300px;max-width:300px", { side: "" }],
			[
				"style of main: max-width:300px",
				{ side: "", css: "#card{min-width:300px}" },
			],
			[
				"style of main: aspect-ratio:2",
				{ side: "", css: "main{height:150px}" },
			],
			[
				"style of card: margin:0 -300px",
				{ side: "", card: "x", css: "#card{max-width:300px}" },
			],
			["style of card: rotate:90deg", { side: "", card: block(10, 300) }],
			[
				"style of card: transform:rotate(90deg)",
				{ side: "", card: block(10, 300) },
			],
			[
				"style of card: offset-path:path('M0,0 L0,90')",
				{ side: "", card: block(10, 300) },
			],
			[
				"style of card: writing-mode:vertical-rl",
				{ side: "", card: "x<br>".repeat(15) },
			],
			[
				"style of main: writing-mode:vertical-rl",
				{ side: "", card: "x<br>".repeat(15) },
			],
			[
				"style of body: writing-mode:vertical-rl, with a limited card",
				{
					side: "",
					card: block(300),
					css: "#card{max-width:80%}",
					change: `document.body.style.writingMode = "vertical-rl"`,
				},
			],
			["style of main: columns:300px", { side: "", css: "#card{width:300px}" }],
			["style of card: columns:1", { side: "", css: "#card{width:300px}" }],
			[
				"style of card: flex-grow:1",
				{ css: "main{display:flex} #card{width:300px}", side: "" },
			],
			[
				"style of card: flex-basis:600px",
				{ css: "main{display:flex} #card{width:300px}", side: "" },
			],
			[
				"style of card: flex:0 1 100%",
				{ css: "main{display:flex} #card{width:300px}", side: "" },
			],
			["style of card: width:100%", { css: "#card{width:300px}", side: "" }],
			[
				"style of card: padding:0 5%",
				{ css: "#card{width:270px;padding:0 15px}", side: "" },
			],
			[
				"style of main: container-type:inline-size",
				{
					side: "",
					css: "#card{width:300px} @container (max-width:9px){#card{width:20px}}",
				},
			],
			[
				"style of main: container-type:inline-size, following",
				{
					side: "",
					css: "@container (max-width:9px){#card{width:300px}} @container (min-width:999px){#card{width:300px}}",
				},
			],
			...["flex-grow:1", "flex-grow:10", "flex-basis:600px"].map((style) => [
				`style of main: display:flex, with a card of ${style}`,
				{
					side: "",
					css: `main{display:flex;flex-direction:column} #card{width:300px;${style};min-height:0}`,
					change: `main.style.flexDirection = "row"`,
				},
			]),
			...[1, 10].map((grow) => [
				`style of card: flex:${grow} 0 auto`,
				{
					side: "",
					card: LONG,
					css: "main{display:flex} #card{width:300px}",
					change: `main.style.flexDirection = "row"; card.style.flex = "${grow} 0 auto"`,
				},
			]),
			...[1, 10].map((grow) => [
				`row instead of a column, with a card of flex:${grow} 0 auto`,
				{
					side: "",
					card: LONG,
					css: `main{display:flex;flex-direction:column} #card{width:300px;flex:${grow} 0 auto}`,
					change: `main.style.flexDirection = "row"`,
				},
			]),
			[
				"a grid with a column of 300px",
				{
					side: "",
					card: "x",
					css: "main{display:grid}",
					change: `main.style.gridTemplateColumns = "300px"`,
				},
			],
			// Something else, with styles that stay as they are.
			...[
				"main{float:left}",
				"main{position:absolute}",
				"main{display:inline-block}",
				"main{display:table}",
				"main{width:max-content;max-width:300px}",
				"main{width:fit-content}",
				"main{min-width:max-content;max-width:300px}",
				"body{display:flex}",
				"body{display:grid}",
				"main{display:flex;flex-direction:column;align-items:start} #card{min-width:100%}",
				"body{display:flex;flex-wrap:wrap}",
				"main{justify-self:start}",
			].map((css) => [
				`text for a wide block, ${css}`,
				{
					side: css.includes("min-width:max-content")
						? "words"
						: TEXT.repeat(3),
					card: "x",
					css,
					change: WIDE,
				},
			]),
			[
				"text for a wide block, in a button",
				{
					body: `<button id="main" style="display:block;padding:0;border:0"><div id="side">${TEXT.repeat(3)}</div><div id="card">x</div></button>`,
					change: WIDE,
				},
			],
			[
				"slot in a box with a width",
				{
					side: "",
					change: `main.attachShadow({mode:"open"}).innerHTML = '<div style="width:300px"><slot></slot></div>'`,
				},
			],
			[
				"host with a width",
				{
					side: "",
					card: `<section id="host"></section>`,
					setup: `host.attachShadow({mode:"open"}).innerHTML = '<div id="card">${TEXT}</div>';`,
					change: `main.style.width = "300px"`,
					target: "#host >>> #card",
				},
			],
			[
				"host with a width, no more",
				{
					side: "",
					css: "main{width:300px}",
					card: `<section id="host"></section>`,
					setup: `host.attachShadow({mode:"open"}).innerHTML = '<div id="card" style="width:300px">${TEXT}</div>';`,
					change: `host.shadowRoot.querySelector("#card").style.width = "100%"; main.style.width = "auto"`,
					target: "#host >>> #card",
				},
			],
			[
				"a widget with a name of its own",
				{
					side: "",
					card: `<my-card id="card" style="display:block">${TEXT}</my-card>`,
					change: `card.attachShadow({mode:"closed"}).innerHTML = '<style>:host{width:300px}</style><slot></slot>'`,
				},
			],
			[
				"an animation that is there on narrow pages",
				{
					side: `<div id="q"><p id="grows">b</p></div>`,
					css: "#q{container-type:inline-size} @keyframes tall{from{height:10px}to{height:400px}} #grows.on{animation:tall 9s linear} @container (max-width:50px){#grows{animation:none!important}}",
					change: `grows.className = "on"`,
				},
			],
		].map(([name, { side = WIDE_BLOCK, card: inner, css = "", ...rest }]) => {
			const [, who, style] =
				/^style of (\w+): (.*?)(?:, following)?$/.exec(name) ?? [];
			const change =
				rest.change ??
				`${who === "body" ? "document.body" : who}.style.cssText = ${JSON.stringify(style)}`;
			return [
				`same size, but ${name.replaceAll(";", " and ")}`,
				card("", "", {
					css,
					setup: rest.setup,
					body:
						rest.body ??
						`<main id="main">${side && `<div id="side">${side}</div>`}${/id="(card|host)"/.test(inner) ? inner : `<div id="card">${inner ?? TEXT.repeat(2)}</div>`}</main>`,
					page: {
						width: 300,
						...(rest.target && { target: rest.target }),
						steps: [{}, {}, {}, { change }, {}, {}, { resize: 500 }, {}],
					},
				}),
			];
		}),
	),
	"gives up a part of its width": card(
		"width:300px;min-width:0;overflow:hidden",
		block(300),
		{
			css: "main{display:flex}",
			page: { width: 500, steps: [{}, {}, {}, { resize: 200 }, {}] },
		},
	),
	"huge width of its own": card("width:950000px", "x"),
	"huge width of its own, in a row that shrinks": card("width:950000px", "x", {
		css: "main{display:flex}",
	}),
	"follows the page until it gets a huge width": card("", TEXT, {
		page: {
			steps: [
				{},
				{},
				{ change: 'card.style.width = "950000px"' },
				{},
				{ change: 'card.style.width = ""' },
				{},
			],
		},
	}),
	"skipped content in the element": card("", "<p>some words</p>x", {
		css: "#card p{content-visibility:auto}",
		page: {
			steps: [{}, {}, { change: 'card.append("more words")' }, {}],
		},
	}),
	"skipped content with a size of its own in the element": card(
		"",
		"<p>some words</p>x",
		{
			css: "#card p{content-visibility:auto;contain-intrinsic-size:auto 170px auto 30px}",
			page: {
				steps: [{}, {}, { change: 'card.append("more words")' }, {}],
			},
		},
	),
	"skipped content far down in the element": card("", "<p>some words</p>x", {
		css: "#card p{content-visibility:auto;margin-top:5000px;contain-intrinsic-width:auto 170px}",
		page: {
			steps: [{}, {}, { change: 'card.append("more words")' }, {}],
		},
	}),
	"hidden content in the element": card("", "<p>some words</p>x", {
		css: "#card p{content-visibility:hidden;contain-intrinsic-size:170px 30px}",
		page: {
			steps: [{}, {}, { change: 'card.append("more words")' }, {}],
		},
	}),
	"skipped content in an element with a fixed width": card(
		"",
		"<p>some words</p>x",
		{
			css: "#card{width:250px} #card p{content-visibility:auto}",
			page: {
				steps: [{}, {}, { change: 'card.append("more words")' }, {}],
			},
		},
	),
	"page that gets a transition with only a delay": card("", LONG, {
		page: {
			steps: [
				{},
				{},
				{ change: 'document.documentElement.style.transition = "all 0s 9s"' },
				{},
				{ change: 'document.documentElement.style.transition = ""' },
				{},
			],
		},
	}),
	"parent that is skipped from the third measurement on": card(
		"",
		block(30, 200),
		{
			page: {
				steps: [
					{},
					{},
					{ change: 'main.style.contentVisibility = "auto"' },
					{},
				],
			},
		},
	),
	"columns in the element": card(
		"",
		'<div><p style="width:30px;height:200px"></p></div>',
		{
			css: "p{margin:0} #card div{columns:3;column-gap:7px}",
			page: { steps: [{}, {}, { change: 'card.append("more")' }, {}] },
		},
	),
	"columns with a width in the element": card(
		"",
		`<div><p style="width:30px;height:200px"></p></div>${TEXT}`,
		{
			css: "p{margin:0} #card div{columns:40px;column-gap:3px}",
			page: { steps: [{}, {}, { change: 'card.append("more")' }, {}] },
		},
	),
	"columns around the element": card(
		"",
		'<p style="width:30px;height:200px"></p>',
		{
			css: "p{margin:0} main{columns:3;column-gap:7px}",
			page: { steps: [{}, {}, { change: 'card.append("more")' }, {}] },
		},
	),
	"columns in a shadow root in the element": card("", "<div></div>", {
		setup:
			'card.firstChild.attachShadow({mode:"open"}).innerHTML = `<div style="columns:3;column-gap:7px"><div style="width:30px;height:200px"></div></div>`;',
		page: { steps: [{}, {}, { change: 'card.append("more")' }, {}] },
	}),
	"half of the page": card("width:50%", TEXT),
	"limited, on a page with a larger minimum": card("max-width:300px", "x", {
		css: "html{min-width:500px}",
	}),
	"scroll bars that everything has": card("", LONG, {
		css: "div,main,p{overflow:auto} main{height:60px}",
		page: { steps: [{}, {}, { change: `main.style.width = "200px"` }, {}] },
	}),
	"animation that the page starts again shortly after": card(
		"width:200px",
		"words",
		{
			css: "#q{container-type:inline-size} @keyframes f{from{opacity:.1}to{opacity:.9}} @container (min-width:300px){#x{animation:f .03s forwards}}",
			body: `<div id="q"><p id="x">x</p></div><main id="main"><div id="card">words</div></main>`,
			page: {
				steps: [
					{},
					{
						after: `x.style.animation = "none"; void x.offsetWidth; x.style.animation = ""; void x.offsetWidth;`,
					},
					{},
					{
						change: `x.style.animation = "none"; void x.offsetWidth; x.style.animation = ""; void x.offsetWidth;`,
					},
					{},
				],
			},
		},
	),
}).map(([name, page]) => ({ ...page, name }));

const CHANGES = [
	"width:300px",
	"width:100%",
	"width:50%",
	"width:auto",
	"min-width:300px",
	"min-width:100px",
	"max-width:300px",
	"max-width:600px",
	"max-width:50%",
	"padding:0 20px",
	"padding:0 5%",
	"margin:0 auto",
	"margin:0 10px",
	"border:5px solid",
	"box-sizing:border-box",
	"display:flex",
	"display:grid",
	"display:block",
	"display:flex;flex-direction:column",
	"flex:1",
	"flex:none",
	"flex-grow:1",
	"overflow:auto",
	"position:relative",
	"position:absolute",
	"float:left",
	"columns:1",
	"height:100px",
	"height:50%",
	"aspect-ratio:3",
	"contain:layout",
	"contain:inline-size",
	"container-type:inline-size",
	"direction:rtl",
	"align-items:center",
	"justify-content:center",
	"gap:20px",
	"zoom:1.5",
	"transition:width 5s",
	"transition:all 5s",
	"font-size:30px",
	"writing-mode:vertical-rl",
	"writing-mode:horizontal-tb",
	"contain:paint",
	"overflow:clip",
	"content-visibility:auto",
	"align-content:center",
	"justify-self:start",
	"scale:0.5",
	"min-width:100%",
];

/** Boxes whose styles change between the measurements, often without a new size. */
export function changingPage(seed) {
	const r = rng(seed * 4513 + 11);
	const some = (count) =>
		Array.from({ length: count }, () => r.pick(CHANGES)).join(";");
	const content = r.pick(["x", "some words", LONG, block(300), block(900)]);
	const steps = [{}, {}];
	for (let index = 0; index < 4; index++) {
		const who = r.pick(["card", "main", "mid", "document.body"]);
		steps.push({
			change: r.chance(0.3)
				? `${who}.style.cssText = ""`
				: `${who}.style.cssText += ";${some(1)}"`,
			...(r.chance(0.15) && { resize: r.pick([300, 600]) }),
		});
		if (r.chance(0.5)) steps.push({});
	}
	return {
		...card("", "", {
			css: `body{${some(r.int(2))}} #mid{${some(r.int(3))}} main{${some(r.int(3))}} #card{${some(r.int(3))}}`,
			body: `<div id="mid"><main id="main"><div id="card">${content}</div></main></div>`,
			page: { steps, width: r.pick([300, 600, 600]) },
		}),
		name: `changing ${seed}`,
	};
}

const ODD_STYLES = [
	"width:300px",
	"width:100%",
	"width:50%",
	"width:min-content",
	"width:fit-content",
	"min-width:300px",
	"min-width:150px",
	"min-width:100%",
	"max-width:300px",
	"max-width:100%",
	"max-width:120px",
	"height:100px",
	"height:50%",
	"height:100%",
	"padding:0 20px",
	"padding:5%",
	"margin:0 auto",
	"margin:0 10%",
	"box-sizing:border-box",
	"border:5px solid",
	"display:flex",
	"display:grid",
	"display:table",
	"display:table-cell",
	"display:inline-table",
	"table-layout:fixed;width:200px",
	"border-spacing:9px",
	"writing-mode:vertical-rl",
	"writing-mode:vertical-lr",
	"flex:0 0 auto",
	"flex:1",
	"position:relative",
	"columns:2",
	"columns:90px",
	"column-count:3;height:50px",
	"rotate:90deg",
	"transform:rotate(90deg)",
	"transform:rotate(30deg)",
	"offset-path:path('M0 0L9 90')",
	"container-type:inline-size",
	"container-type:size;height:90px",
	"float:left",
	"overflow:hidden",
	"content-visibility:auto",
	"content-visibility:hidden",
];

/** Few boxes with rare styles, queries that change them, and a page with transitions. */
export function oddPage(seed) {
	const r = rng(seed * 7919 + 3);
	const some = (count) =>
		Array.from({ length: count }, () => r.pick(ODD_STYLES)).join(";");
	const query = () =>
		r.chance(0.5)
			? `@container(${r.pick(["min-width:250px", "max-width:250px", "min-width:90px", "min-width:5000px"])}){#card{${r.pick(["width:200px", "width:auto", "min-width:260px", "max-width:90px", "padding:0 30px", "font-size:30px", "min-width:0"])}}}`
			: "";
	const content = r.pick([
		"x",
		"x<br>".repeat(9),
		"some words",
		TEXT,
		LONG,
		block(300),
		block(30, 200),
	]);
	const transition = r.pick(["", "", "all 0s .3s", "transform 0s .3s"]);
	let css = `html{transition:${transition}} body{${some(r.int(2))}} #mid{${some(r.int(3))}} main{${some(r.int(3))}} #card{${some(r.int(3))}} ${query()} ${query()}`;
	let change = `${r.pick(["card", "main", "mid"])}.style.cssText = "${some(1)}"`;
	// Chromium hangs on some tables in columns on a very wide page, for the baseline too.
	if (`${css}${change}`.includes("table")) {
		css = css.replaceAll("column", "ignored");
		change = change.replaceAll("column", "ignored");
	}
	return {
		...card("", "", {
			css,
			body: `<div id="mid"><main id="main"><div id="card">${content}</div></main></div>`,
			page: { width: r.pick([300, 600]), steps: [{}, {}, { change }, {}] },
		}),
		name: `odd ${seed}`,
	};
}
