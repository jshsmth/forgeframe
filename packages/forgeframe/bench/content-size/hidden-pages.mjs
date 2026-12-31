/**
 * Pages from a review, about content that is not shown, whose style the browser has
 * not computed: asking for it can download a font. And pages that replace what the
 * measurement asks, or change their animations while it runs.
 */
import { rng } from "../rng.mjs";
import { area, block, card, TEXT } from "./pages.mjs";

/** No real font, but the browser announces it like one. */
const FONT =
	"@font-face{font-family:brand;src:url(data:font/woff2;base64,AAAA)}";
const LISTENS =
	'document.fonts.addEventListener("loading", () => card.append(" some more words"));';
const POLYFILL = "performance.memory ??= { usedJSHeapSize: 0 };";

const helped = (style, tag = "aside", setup = "") =>
	card("", `words<${tag}><p>help text</p></${tag}>`, {
		css: `${FONT} aside{display:none} p{font-family:brand;${style}}`,
		setup: setup + LISTENS,
		page: { steps: [{}, { settle: 80 }, {}] },
	});

/** An element that hears of the styles of the measurement, and then does something. */
const alert = (reaction, css = "", setup = "") =>
	card("", "", {
		css: `@keyframes k{from{opacity:.2}to{opacity:.8}} ${css}`,
		body: `<main id="main"><x-alert id="card"><div id="b">b</div><div id="c">c</div>${block(300)}</x-alert></main>`,
		setup: `var find = (id) => document.getElementById(id), fade = { opacity: [0.1, 0.7] }, armed = false; ${setup}
			customElements.define("x-alert", class extends HTMLElement {
				static observedAttributes = ["style"];
				attributeChangedCallback(_name, old, now) {
					if (armed && now?.includes("important") && !old?.includes("important")) { ${reaction} }
				}
			});`,
		page: { steps: [{ change: "armed = true" }, {}] },
	});
const RESTART =
	'find("b").style.animation = "none"; getComputedStyle(find("b")).opacity; find("b").style.animation = "";';
const MOVES = 'var moved = find("b").animate(fade, 9999999);';

export const HIDDEN_PAGES = Object.entries({
	"hidden help text as wide as some digits of a font": helped("max-width:60ch"),
	"hidden help text with room by the height of a font": helped("padding:1ex"),
	"hidden help text in a font": helped(""),
	"closed dialog as wide as some digits of a font": helped(
		"max-width:60ch",
		"dialog",
	),
	"hidden help text by a font, made up memory": helped(
		"max-width:60ch",
		"aside",
		POLYFILL,
	),
	"areas that were scrolled and are then skipped": card(
		"",
		`<div id="skipped">${area("inside")}</div>${block(340)}`,
		{
			page: {
				steps: [
					{ change: 'document.querySelector("#inside").scrollTop = 35' },
					{
						change:
							'document.querySelector("#skipped").style.contentVisibility = "hidden"',
					},
					{},
					{
						change:
							'document.querySelector("#skipped").style.contentVisibility = ""',
					},
					{},
				],
			},
		},
	),
	"area in a shadow root of an element without a box": card(
		"",
		`<div class="shadow" id="host" style="display:contents"></div>${block(340)}`,
		{
			page: {
				steps: [
					{
						change:
							'document.querySelector("#host").shadowRoot.lastChild.scrollTop = 35',
					},
					{},
				],
			},
		},
	),
	"performance is a text of the page, with a clock": card("", TEXT, {
		setup:
			'String.prototype.now = () => Performance.prototype.now(); var performance = "good";',
	}),
	"root of a frame that hides its parent": card(
		"",
		'<iframe id="inner" style="border:0;width:100%;height:60px"></iframe>',
		{
			setup: `${POLYFILL} { const inner = document.querySelector("#inner").contentDocument;
				inner.open(); inner.write("<!doctype html><p>"); inner.close();
				const form = inner.createElement("form");
				form.innerHTML = '<input name="parentElement">' + "${TEXT}".repeat(20);
				inner.replaceChild(form, inner.documentElement); }`,
			page: {
				steps: [
					{
						change:
							'document.querySelector("#inner").contentWindow.scrollTo(0, 50)',
					},
					{},
				],
			},
		},
	),
	"starts an animation again while it is measured": alert(
		RESTART,
		"#b{animation:k 9999999s}",
	),
	"takes an effect away and starts again while it is measured": alert(
		`for (const animation of find("b").getAnimations()) animation.effect = null; ${RESTART}`,
		"#b{animation:k 9999999s}",
	),
	"moves an effect and starts again while it is measured": alert(
		`for (const animation of find("b").getAnimations()) animation.effect.target = find("c"); ${RESTART}`,
		"#b{animation:k 9999999s}",
	),
	"moves an animation of a script while it is measured": alert(
		'find("c").animate(fade, 9999999); moved.effect.target = find("c");',
		"",
		MOVES,
	),
	"replaces an effect while it is measured": alert(
		'moved.effect = new KeyframeEffect(find("c"), fade, 9999999); find("c").animate(fade, 9999999);',
		"",
		MOVES,
	),
	"moves an animation to another pseudo-element while it is measured": alert(
		'moved.effect.pseudoElement = "::after"; find("b").animate(fade, { duration: 9999999, pseudoElement: "::after" });',
		'#b::before,#b::after{content:"x";display:inline-block}',
		'var moved = find("b").animate(fade, { duration: 9999999, pseudoElement: "::before" });',
	),
}).map(([name, page]) => ({ ...page, name }));

/** Ways to have content that is not shown, or that has no box of its own. */
const HIDES = [
	(inner) => `<div style="display:none">${inner}</div>`,
	(inner) => `<div class="narrow">${inner}</div>`,
	(inner) => `<div hidden>${inner}</div>`,
	(inner) => `<div hidden="until-found">${inner}</div>`,
	(inner) => `<div style="content-visibility:hidden">${inner}</div>`,
	(inner) =>
		`<div style="height:900px"></div><div style="content-visibility:auto">${inner}</div>`,
	(inner) => `<details><summary>more</summary>${inner}</details>`,
	(inner) => `<dialog>${inner}</dialog>`,
	(inner) => `<div popover>${inner}</div>`,
	(inner) => `<div style="visibility:hidden">${inner}</div>`,
	(inner) => `<div style="display:contents">${inner}</div>`,
	(inner) => `<canvas width="20" height="20">${inner}</canvas>`,
	(inner) => `<video width="20" height="20">${inner}</video>`,
	(inner) => `<object data="data:,">${inner}</object>`,
	(inner) => `<svg width="20" height="20"><defs>${inner}</defs></svg>`,
	(inner) => `<div class="shadow">${inner}</div>`,
	() =>
		'<select><option>one<option class="styled">two<optgroup class="styled"><option>three</optgroup></select>',
	() => '<select size="2"><option class="styled">two</select>',
	() => '<datalist><option class="styled">two</datalist>',
];
const LENGTHS = ["9ch", "2ex", "2lh", "2cap", "2ic", "30px", "20cqw", "50%"];

/** Content that is hidden in some way, with fonts, areas and animations in it. */
export function hiddenPage(seed) {
	const r = rng(seed * 6007 + 41);
	const style = () =>
		`${r.pick(["max-width", "padding", "width", "text-indent", "font-size", "translate"])}:${r.pick(LENGTHS)};${r.chance(0.7) ? `font-family:${r.pick(["brand", "other"])};` : ""}${r.chance(0.2) ? "font-size-adjust:from-font;" : ""}`;
	let count = 0;
	const content = () =>
		r.pick([
			() => `<p class="styled">word</p>`,
			() => `<p style="${style()}">word</p>`,
			() => area(`area${count++}`, style()),
			() => `<p class="styled moving">word</p>`,
			() => `<section><b class="styled">word</b></section>`,
		])();
	const hidden = () => {
		const inner = content() + (r.chance(0.5) ? content() : "");
		return r.pick(HIDES)(r.chance(0.2) ? r.pick(HIDES)(inner) : inner);
	};
	const parts = Array.from({ length: 1 + r.int(4) }, hidden);
	const show = r.pick([
		'for (const element of document.querySelectorAll("details,dialog")) element.open = true',
		'for (const element of document.querySelectorAll("[hidden]")) element.hidden = false',
		'for (const element of document.querySelectorAll("[style*=display],[style*=visibility]")) element.removeAttribute("style")',
		'card.append(" more words")',
	]);
	return {
		...card(
			r.pick(["", "", "", "max-width:60%", "width:300px"]),
			`words${parts.join("")}${r.chance(0.6) ? block(340) : ""}`,
			{
				css: `${FONT} @font-face{font-family:other;src:url(data:font/woff2;base64,BBBB)}
					${r.chance(0.5) ? "body{container-type:inline-size}" : ""}
					.styled{${style()}} .moving{animation:fade ${r.pick([".05s", "9999999s"])};transition:opacity 9999999s}
					.narrow{display:none} @container(${r.pick(["min", "max"])}-width:${r.pick([90, 300, 600, 900])}px){.narrow{display:block}}`,
				setup:
					(r.chance(0.3) ? POLYFILL : "") +
					(r.chance(0.5) ? LISTENS : "") +
					'for (const element of document.querySelectorAll(".scrolls")) element.scrollTop = 35;',
				// A font and a short animation are over before the next measurement.
				page: { steps: [{}, { settle: 80 }, { before: show, settle: 80 }, {}] },
			},
		),
		name: `hidden ${seed}`,
	};
}
