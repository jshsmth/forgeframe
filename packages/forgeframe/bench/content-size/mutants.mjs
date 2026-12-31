// biome-ignore-all lint/suspicious/noTemplateCurlyInString: these are pieces of source code
/** A faster way to find what scrolls, which misses some and can download a font. */
const LOOKS = 'getComputedStyle(element).overflowX !== "visible"';

/**
 * Realistic mistakes to plant in `content-size.ts`: what a text in its source
 * becomes. A suite that does not notice one of them proves too little.
 */
const WALK = {
	"forgets inner trees": ["if (inner) yield* elementsIn(inner);", ""],
	"forgets frames": [
		"(element as HTMLIFrameElement).contentDocument",
		"undefined",
	],
	"forgets shadow roots": ["element.shadowRoot ??", ""],
	"forgets sideways scrolling": [
		"if (scrollLeft || scrollTop)",
		"if (scrollTop)",
	],
	"forgets that a page scrolls": [
		"yield element;",
		'if (element.localName !== "html") yield element;',
	],
	"forgets that a body scrolls": [
		"yield element;",
		'if (element.localName !== "body") yield element;',
	],
	"forgets that a line of text scrolls": [
		"yield element;",
		'if (element.localName !== "input") yield element;',
	],
	"trusts a memory that the page made up": [
		"yield element;",
		`if (!("memory" in Object(window.performance)) || ${LOOKS} || /^(html|body|input)$/.test(element.localName)) yield element;`,
	],
	"never looks for scrolled areas": [
		"yield element;",
		"if (/^(html|body|input|select|textarea)$/.test(element.localName)) yield element;",
	],
	"asks for the style of what is not shown": [
		"yield element;",
		`if (${LOOKS} || /^(html|body|input|select|textarea)$/.test(element.localName)) yield element;`,
	],
	"never looks at what is not shown": [
		"yield element;",
		"if (element.checkVisibility?.() !== false) yield element;",
	],
	"needs the performance of the browser": [
		"yield element;",
		'if ("memory" in performance || element) yield element;',
	],
	"scrolls back smoothly": ['behavior: "instant"', 'behavior: "auto"'],
	"announces scrolls that nobody made": ["restored.add(element);", ""],
	"holds back every scroll of a scrolled area": [
		"if (isAt(element, position)) continue;",
		"restored.add(element); if (isAt(element, position)) continue;",
	],
	"hides a scroll the page has not heard of": [
		"&& isAt(element, announced.get(element))",
		"",
	],
	"keeps listening": ["{ capture: true, signal }", "{ capture: true }"],
};
const ANIMATIONS = {
	"leaves new animations running": ["animation.cancel()", "void 0"],
	"leaves restarted animations at their start": [
		"else if (animation.animationName) animation.currentTime = times[old] ?? null;",
		"",
	],
	"changes all animations before it asks for the state": [
		'return animation.playState === "finished"; }); return { before, ended };',
		'return true; }).filter(({ playState }) => playState === "finished"); return { before, ended };',
	],
	"never asks for the state": [
		'return animation.playState === "finished"; });',
		"return true; });",
	],
	"mixes up the elements": ["a.effect?.target === b.effect?.target &&", ""],
	"mixes up the animations of an element": [
		"(a.animationName ?? a.transitionProperty) === (b.animationName ?? b.transitionProperty)",
		"true",
	],
	"mixes up an element and its pseudo-element": [
		"a.effect?.pseudoElement === b.effect?.pseudoElement &&",
		"",
	],
	"tells the animations apart before it measures": [
		"const times = before.map(({ currentTime }) => currentTime);",
		"const times = before.map(({ currentTime }) => currentTime); const early = before.map(({ effect, animationName, transitionProperty }) => ({ effect: { target: effect?.target, pseudoElement: effect?.pseudoElement }, animationName, transitionProperty }) as StyleAnimation);",
		"before.findIndex((other)",
		"early.findIndex((other)",
	],
	"takes no name for a name": [
		"(a.animationName ?? a.transitionProperty) === (b.animationName ?? b.transitionProperty)",
		"`${a.animationName ?? a.transitionProperty}` === `${b.animationName ?? b.transitionProperty}`",
	],
	"lets an animation end twice": [
		"animation.animationName === animationName,",
		"false,",
	],
	"lets a transition end that never ran": ["elapsedTime === 0", "false"],
	"hides ends for ever": ["if (isOld && frame)", "if (isOld)"],
	"waits for ever": ["waitFrames(count - 1)", "waitFrames(count)"],
};
const STYLES = {
	"leaves an empty attribute": [
		'if (!hadStyles && element.hasAttribute("style"))',
		"if (false)",
	],
	"puts back an attribute that the page removed": [
		'if (!hadStyles && element.hasAttribute("style")) element.removeAttribute("style");',
		'element.toggleAttribute("style", hadStyles);',
	],
	"loses to an important style": [
		'(name, value, "important")',
		"(name, value)",
	],
	"forgets the styles of the page": [
		"for (const [name, value] of Object.entries(styles))",
		'style.cssText = ""; for (const [name, value] of Object.entries(styles))',
	],
	"writes all styles at once": [
		'for (const [name, value] of Object.entries(styles)) if (value) style.setProperty(name, value, "important");',
		'style.cssText = saved + ";" + Object.entries(styles).map(([name, value]) => value ? `${name}:${value} !important;` : "").join("");',
	],
	"restores through the attribute": [
		"style.cssText = saved;",
		'element.setAttribute("style", saved);',
	],
	"keeps a limit in shares": [
		"const { display, maxWidth, minWidth } = getComputedStyle(element);",
		'const { display, minWidth } = getComputedStyle(element); const maxWidth = "";',
	],
	"reads the limit before the test ends a transition": [
		"return page.keep(() => {",
		"return page.keep(() => { const { maxWidth } = { ...getComputedStyle(element), maxWidth: getComputedStyle(element).maxWidth };",
		"const { display, maxWidth, minWidth }",
		"const { display, minWidth }",
	],
	"keeps a minimum in shares": ['minWidth.includes("%") && "0"', "false"],
	"cannot widen an inline element": [
		'display === "inline" && "inline-block"',
		"false",
	],
	"tests while it shrinks": ['"flex-shrink": "0",', ""],
	"tests without the page as container": ['transform: "translate(0)",', ""],
	"tests with the minimum of the page": ['"min-width": "0",', ""],
};
/** The test for a fixed width, and what comes of it. */
const TEST = {
	"never tests": [
		"element === document.documentElement ? undefined : readFixedWidth(element)",
		"undefined as number | undefined",
	],
	"tests the page itself": [
		"element === document.documentElement ? undefined : readFixedWidth(element)",
		"readFixedWidth(element)",
	],
	"takes a width that nothing changes for free": [
		"if (fixed !== undefined)",
		"if (fixed)",
	],
	"never looks at a page without room": [
		"const width = measureIn(NO_ROOM);",
		"const width = widthOf(element);",
	],
	"never looks at a page with any room": [
		"width === measureIn(ANY_ROOM)",
		"width === widthOf(element)",
	],
	"turns the order of the widths around": [
		"const width = measureIn(NO_ROOM);",
		"const width = measureIn(ANY_ROOM);",
		"width === measureIn(ANY_ROOM)",
		"width === measureIn(NO_ROOM)",
	],
	"leaves out no room when any room is enough": [
		"const width = measureIn(NO_ROOM);",
		"const now = widthOf(element); const most = measureIn(ANY_ROOM); if (most > 900_000 && most !== now) return undefined; const width = measureIn(NO_ROOM);",
	],
	"leaves out any room when no room is enough": [
		"const width = measureIn(NO_ROOM);",
		"const now = widthOf(element); const width = measureIn(NO_ROOM); if (width !== now) return undefined;",
	],
	"takes a page of a few pixels for no room": ['"1px"', '"9px"'],
	"takes a large page for any room": ['"1000000px"', '"2000px"'],
	"returns the width it has": ["{ width: fixed,", "{ width: widthOf(element),"],
	"takes the height from before the test": [
		"const fixed =",
		"const { height } = element.getBoundingClientRect(); const fixed =",
		"height: element.getBoundingClientRect().height };",
		"height };",
	],
	"returns the last size": [
		`	page: PageKeeper,
): { width: number; height: number } {`,
		`	page: PageKeeper & { last?: { width: number; height: number }; size?: string },
): { width: number; height: number } {
	const size = \`\${element.scrollWidth} \${element.scrollHeight}\`;
	if (page.size === size && page.last) return page.last;
	page.size = size;
	page.last = measureAgain(element, page);
	return page.last;
}
function measureAgain(element: MeasuredElement, page: PageKeeper): { width: number; height: number } {`,
	],
};
export const MUTANTS = { ...WALK, ...ANIMATIONS, ...STYLES, ...TEST };

/** The source with one mistake, or an error when its text is not there. */
export function plant(source, [from, to, ...more]) {
	const literal = from.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const pattern = new RegExp(literal.replace(/\s+/g, "\\s+"), "g");
	const found = source.match(pattern)?.length ?? 0;
	if (found !== 1) throw new Error(`Found ${found} times: ${from}`);
	const mistaken = source.replace(pattern, () => to.trim());
	return more.length > 0 ? plant(mistaken, more) : mistaken;
}
