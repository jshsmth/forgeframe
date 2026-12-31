/**
 * Pages from a review, about animations that depend on each other: a container
 * whose width moves, with content that moves by a share of it or in its queries,
 * and scripts that animate the same elements.
 */
import { rng } from "../rng.mjs";
import { block, card, TEXT } from "./pages.mjs";

const nested = (css, change) =>
	card("", `<div id="d"><i id="e"></i></div>${block(340)}`, {
		css: `body,#d{container-type:inline-size} #e{display:block;height:20px} ${css}`,
		page: { steps: [{}, {}, { change }, {}, {}] },
	});

const animated = (animation, change = "") =>
	card("", `<div id="b">word</div>${block(340)}`, {
		css: `body{container-type:inline-size}
			@keyframes k{from{opacity:.3}to{opacity:.6}} @keyframes m{from{opacity:.3}to{opacity:.6}}
			@keyframes undefined{from{width:300px;opacity:.2}to{width:30px;opacity:.9}}
			@container(min-width:360px){#b{animation:${animation}}}`,
		page: { steps: [{}, { change }, {}, { change }, {}] },
	});
const FADE = "b.animate({ opacity: [0.1, 0.7] }, { duration: 1e5 }).pause()";

export const NESTED_PAGES = Object.entries({
	"container that jumps, share of it that moves": nested(
		"#d{width:70cqw;transition:width 60s steps(2,start)} #e{width:30cqw;transition:width 9999999s linear}",
	),
	"container that jumps, query that fades": nested(
		"#d{width:70cqw;transition:width 60s steps(2,start)} #e{opacity:.3;transition:opacity 9999999s} @container(min-width:2000px){#e{opacity:.9}}",
	),
	"entrance and endless animation under one of a script": nested(
		"@keyframes in{from{translate:0 9px}} @keyframes grow{from{width:200px}to{width:300px}} @container(min-width:360px){#e{animation:in .05s,grow 50s infinite}}",
		'document.querySelector("#e").animate({ width: ["500px", "600px"] }, { duration: 1e5 }).pause()',
	),
	"same name twice under an animation of a script": animated(
		"k .05s,k 50s linear -9s paused",
		FADE,
	),
	"two names under an animation of a script": animated(
		"m .05s,k 50s linear -9s paused",
		FADE,
	),
	"animation called undefined beside one of a script": animated(
		"undefined .05s",
		FADE,
	),
	"element that removes an empty style": card(
		"",
		'<x-tidy id="b">word</x-tidy>',
		{
			setup: `customElements.define("x-tidy", class extends HTMLElement {
				static observedAttributes = ["style"];
				attributeChangedCallback() {
					if (this.getAttribute("style") === "") this.removeAttribute("style");
				}
			});`,
			page: { target: "#b", steps: [{}, {}, {}] },
		},
	),
	"measured element that removes an empty style": card("color:red", TEXT, {
		body: `<main><x-tidy id="card" style="color:red">${TEXT}</x-tidy></main>`,
		setup: `customElements.define("x-tidy", class extends HTMLElement {
				static observedAttributes = ["style"];
				attributeChangedCallback() {
					if (!this.style.length) this.removeAttribute("style");
				}
			});`,
		page: { steps: [{}, {}, {}] },
	}),
	"measured element that takes off its style once it is put back": card(
		"",
		'<x-tidy id="b" style="color:red">word</x-tidy>',
		{
			setup: `customElements.define("x-tidy", class extends HTMLElement {
				static observedAttributes = ["style"];
				attributeChangedCallback(_name, old, now) {
					if (old?.includes("important") && !now.includes("important")) this.removeAttribute("style");
				}
			});`,
			page: { target: "#b", steps: [{}, {}, {}] },
		},
	),
}).map(([name, page]) => ({ ...page, name }));

const KEYFRAMES = `@keyframes w1{from{width:100px}to{width:350px}} @keyframes w2{from{width:400px}to{width:50px}}
	@keyframes fade{from{opacity:.2}to{opacity:.8}} @keyframes h{from{height:10px}to{height:70px}}
	@keyframes width{from{opacity:.3}to{opacity:.6}}
	.q{container-type:inline-size} p{margin:0} #a::before,#c::after,#d::before{content:".";display:inline-block}`;
/** The long ones stand still, or a width would differ by the millisecond. */
const TIMES = [
	".05s",
	".05s forwards",
	"9999999s linear",
	"9999999s linear -4999999s",
	"50s paused",
	".03s 2 forwards",
	"9999999s 0s reverse",
];
const TRANSITIONS = [
	"none",
	"width .05s steps(1,end)",
	"all 9999999s linear",
	"opacity .05s",
	"width 0s .04s",
	"width 60s steps(2,start)",
];
const IDS = ["a", "b", "c", "d", "e"];

/** Containers in each other, all of which can move, with a script that joins in. */
export function nestedPage(seed) {
	const r = rng(seed * 7919 + 29);
	const animation = () =>
		`${r.pick(["w1", "w2", "fade", "h", "width"])} ${r.pick(TIMES)}`;
	const style = () =>
		r.pick([
			`animation:${animation()}`,
			`animation:${animation()},${animation()}`,
			`width:${r.pick([60, 120, 250, 330])}px`,
			`width:${r.pick([30, 70])}cqw`,
			`display:${r.pick(["none", "block", "inline-block"])}`,
			`opacity:${r.pick([0.4, 0.7])}`,
		]);
	const rules = Array.from({ length: 3 + r.int(4) }, () => {
		const target = r.pick(["#a", "#b", "#c", "#d", "#e", "#a::before", "#c::after"]); // biome-ignore format: a list
		return `@container(${r.pick(["min", "max"])}-width:${r.pick([40, 90, 150, 240, 300, 360, 600, 900])}px){${target}{${style()}}}`;
	});
	for (let count = 1 + r.int(3); count > 0; count--)
		rules.push(`#${r.pick(IDS)}{${style()};transition:${r.pick(TRANSITIONS)}}`);
	const change = () => {
		const one = `document.querySelector("#${r.pick(IDS)}")`;
		return r.pick([
			`${one}.animate({ opacity: [0.1, 0.7] }, { duration: 1e9, fill: "${r.pick(["none", "both"])}" })`,
			`${one}.animate({ width: ["90px", "310px"] }, 1e9).currentTime = ${r.pick([0, 9000])}`,
			`for (const animation of ${one}.getAnimations({ subtree: true })) ${r.pick(["if (animation.playbackRate) animation.finish()", "animation.cancel()", "animation.playbackRate = 0", "animation.currentTime = 0"])}`,
			`${one}.style.cssText = "${style()}"`,
			`${one}.classList.toggle("q")`,
			`${one}.append("more words")`,
		]);
	};
	const inner = () => (r.chance(0.6) ? ' class="q"' : "");
	return {
		...card(
			r.pick(["", "", "", "max-width:60%", "width:300px"]),
			`<div id="a"${inner()}><div id="b"${inner()}><p id="c">${r.pick(["word", TEXT])}</p><div id="d"${inner()}><i id="e">e</i></div></div></div>${r.chance(0.7) ? block(340) : ""}`,
			{
				css: `${r.chance(0.7) ? "body{container-type:inline-size}" : ""} ${KEYFRAMES} ${rules.join("\n")}`,
				setup: r.chance(0.5) ? change() : "",
				page: {
					steps: [
						{},
						...Array.from({ length: 4 }, () => ({
							...(r.chance(0.6) && { change: change() }),
							...(r.chance(0.15) && { resize: r.pick([250, 500, 900]) }),
						})),
					],
				},
			},
		),
		name: `nested ${seed}`,
	};
}
