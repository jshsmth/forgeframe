// biome-ignore-all lint/suspicious/noTemplateCurlyInString: these are pieces of source code
/**
 * Realistic mistakes to plant in `content-size.ts`: what a text in its source
 * becomes. A suite that does not notice one of them proves too little.
 */

/**
 * Trusts the styles without asking whether the last test agrees. That test would
 * hide most mistakes in the proof, so the proof has to pass every page without it.
 */
export const PROOF_ALONE = [
	`const wasFixed = last === width;
	const isProven =
		(wasFixed || last === excess) && readIsFixed(element) === wasFixed;`,
	`const wasFixed = readIsFixed(element);
	const isProven = wasFixed !== undefined;`,
];

/** Without the word that the last test has, planted in the whole measurement. */
export const MEMORY_MUTANTS = {
	"trusts the styles alone": PROOF_ALONE,
	"forgets that the width changed": [
		"const wasFixed = last === width;",
		"const wasFixed = last > 0;",
	],
	"forgets that the excess changed": [
		"(wasFixed || last === excess)",
		"(wasFixed || last < 1)",
	],
	"takes a fixed width for fluid": [
		"const result = least === most ? least : excess;",
		"const result = excess;",
	],
};

/** Planted in a version that trusts the proof alone. */
export const MUTANTS = {
	"forgets inner trees": ["if (inner) findScrolled(inner, found);", ""],
	"forgets frames": [
		"(element as HTMLIFrameElement).contentDocument",
		"undefined",
	],
	"forgets shadow roots": ["element.shadowRoot ??", ""],
	"forgets sideways scrolling": [
		"(element.scrollLeft || element.scrollTop)",
		"element.scrollTop",
	],
	"forgets that the page scrolls": ["(?!html|body|input)", ""],
	"scrolls back smoothly": ['behavior: "instant"', 'behavior: "auto"'],
	"leaves new animations running": [
		"if (!state) animation.cancel();",
		"if (!state) return false;",
	],
	"leaves restarted animations at their start": [
		"else if (animation.animationName) animation.currentTime = state[1];",
		"",
	],
	"mixes up the animations of an element": [
		"${animationName ?? transitionProperty}",
		"",
	],
	"mixes up an element and its pseudo-element": [
		"${effect?.pseudoElement} ",
		"",
	],
	"mixes up the elements": ["oldTarget === target &&", ""],
	"lets an animation end twice": [
		'return animation.playState === "finished";',
		"return false;",
	],
	"lets a transition end that never ran": ["elapsedTime === 0", "false"],
	"announces scrolls that nobody made": ["restored.add(element);", ""],
	"hides a scroll the page has not heard of": [
		" && isAt(element, announced.get(element))",
		"",
	],
	"hides ends for ever": ["performance.now() - endedAt < 100", "true"],
	"keeps listening": ["{ capture: true, signal }", "{ capture: true }"],
	"leaves an empty attribute": [
		'element.toggleAttribute("style", hadStyles);',
		"",
	],
	"loses to an important style": ['value, "important")', "value)"],
	"restores through the attribute": [
		"style.cssText = saved;",
		'element.setAttribute("style", saved);',
	],
	"returns the last size": [
		`	page: PageKeeper,
): Size {`,
		`	page: PageKeeper & { last?: Size; size?: string },
): Size {
	const size = \`\${element.scrollWidth} \${element.scrollHeight}\`;
	if (page.size === size && page.last) return page.last;
	page.size = size;
	page.last = measureAgain(element, page);
	return page.last;
}
function measureAgain(element: MeasuredElement, page: PageKeeper): Size {`,
	],
	"keeps a limit in shares": [
		'"max-width": styleOf(element).maxWidth.includes("%") && "none",',
		"",
	],
	"reads the limit once, before the test ends a transition": [
		"const free = () => ({",
		"const free = ((once) => () => once)({",
	],
	"keeps a minimum in shares": [
		'"min-width": minWidth.includes("%") && "0",',
		"",
	],
	"cannot widen an inline element": [
		'display: display === "inline" && "inline-block",',
		"",
	],
	"tests while it shrinks": ['"flex-shrink": "0"', ""],
	"tests without the page as container": ['transform: "translate(0)",', ""],
	"forgets to test an element without a width": ["width >= 0", "width > 0"],
	"tests one width": ["if (least === most)", "if (least > 1)"],
	"trusts a page with transitions": [
		"/[1-9]/.test(style.transition) ? undefined : isFixed",
		"isFixed",
	],
	"trusts an element in a shadow root": [
		"if (!box) return undefined;",
		"if (!box) return isFixed;",
	],
	"trusts any tag": ["(?:html|body|main|div|section|form)", "\\S+"],
	"trusts slotted elements": [" || box.assignedSlot", ""],
	"trusts negative margins": [
		"(((none|auto|[\\d.px%]+) )+)",
		"(((none|auto|[-\\d.px%]+) )+)",
	],
	"trusts keywords as a minimum": [
		"(auto|[\\d.px%]+)",
		"(auto|max-content|min-content|[\\d.px%]+)",
	],
	"trusts positions": ["position float", "float"],
	"trusts floats": ["position float", "position"],
	"trusts a box in a container query": [
		"container-type aspect-ratio",
		"aspect-ratio",
	],
	"trusts a ratio": ["aspect-ratio columns", "columns"],
	"trusts columns": ["columns rotate", "rotate"],
	"trusts turned boxes": ["rotate scale", "scale"],
	"trusts scaled boxes": ["scale transform", "transform"],
	"trusts transformed boxes": ["transform writing-mode", "writing-mode"],
	"trusts vertical text": ["writing-mode zoom", "zoom"],
	"trusts zoomed boxes": ["writing-mode zoom", "writing-mode"],
	"trusts only the element": ["if (box === getRoot())", "if (true)"],
	"trusts any parent": [
		"isFixed || (hasOwnWidth && box === element) ? undefined",
		"true ? undefined",
	],
	"trusts a row around a parent with a width": [
		"(hasOwnWidth && box === element)",
		"hasOwnWidth",
	],
	"stops at a fixed box": [
		"return readIsFixed( element,",
		"return isFixed || readIsFixed( element,",
	],
	"forgets a share as the limit": [
		"least + limits + maxWidth",
		"least + limits",
	],
	"forgets shares of a fixed box": ["least + limits + maxWidth", "maxWidth"],
	"forgets that a flex item grows": ["/ 0 \\S+ auto $/.test(limits)", "true"],
	"mistakes a large growth for none": ["/ 0 \\S+ auto $/", "/0 \\S+ auto $/"],
	"forgets the basis of a flex item": ["/ 0 \\S+ auto $/", "/ 0 \\S+ \\S+ $/"],
	"forgets the minimum": [
		"(parseFloat(least) || 50) >= content",
		"50 >= content",
	],
	"forgets the padding": [
		'- 4 * Math.max(...padding.split(" ").map(parseFloat))',
		"",
	],
	"trusts the style over the box": [
		"width === style.width",
		"/px/.test(width)",
	],
	"trusts an animated width": ["|| box.getAnimations().length", ""],
	"takes a width for a share": ["/px/.test(width) ||", ""],
};

/** The source with one mistake, or an error when its text is not there. */
export function plant(source, [from, to]) {
	const literal = from.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const pattern = new RegExp(literal.replace(/\s+/g, "\\s+"), "g");
	if (!pattern.test(source)) throw new Error(`Not in this version: ${from}`);
	return source.replace(pattern, () => to);
}
