// biome-ignore-all lint/suspicious/noTemplateCurlyInString: these are pieces of source code
/**
 * Realistic mistakes to plant in `content-size.ts`: what a text in its source
 * becomes. A suite that does not notice one of them proves too little.
 */
const WALK = {
	"forgets inner trees": ["if (inner) visitElements(inner, visit);", ""],
	"forgets frames": [
		"(element as HTMLIFrameElement).contentDocument",
		"undefined",
	],
	"forgets shadow roots": ["element.shadowRoot ??", ""],
	"forgets sideways scrolling": [
		"(element.scrollLeft || element.scrollTop)",
		"element.scrollTop",
	],
	"forgets that a page scrolls": ["!element.parentElement ||", ""],
	"forgets that a body scrolls": ["(?!body|input)", ""],
	"scrolls back smoothly": ['behavior: "instant"', 'behavior: "auto"'],
	"announces scrolls that nobody made": [
		"restored.add(element);\n				element.scrollTo",
		"element.scrollTo",
	],
	"holds back every scroll of a scrolled area": [
		"if (isAt(element, position)) continue; restored.add(element);",
		"restored.add(element); if (isAt(element, position)) continue;",
	],
	"hides a scroll the page has not heard of": [
		"&& isAt(element, announced.get(element))",
		"",
	],
	"keeps listening": ["{ capture: true, signal }", "{ capture: true }"],
};
const ANIMATIONS = {
	"leaves new animations running": [
		"if (!state) animation.cancel();",
		"if (!state) continue;",
	],

	"leaves restarted animations at their start": [
		"else if (animation.animationName) animation.currentTime = state[1];",
		"",
	],
	"mixes up the elements": ["oldTarget === target &&", ""],
	"mixes up the animations of an element": [
		"${animationName ?? transitionProperty}",
		"",
	],
	"mixes up an element and its pseudo-element": [
		"${effect?.pseudoElement} ",
		"",
	],
	"lets an animation end twice": [": isOneOf(ended));", ": false);"],

	"lets a transition end that never ran": ["elapsedTime === 0", "false"],
	"hides ends for ever": ["frame > 0 &&", ""],
	"waits for ever": ["waitFrames(count - 1)", "waitFrames(count)"],
};
const STYLES = {
	"leaves an empty attribute": [
		'element.toggleAttribute("style", hadStyles);',
		"",
	],
	"loses to an important style": [
		'styles[name], "important")',
		"styles[name])",
	],
	"forgets the styles of the page": [
		"for (const name in styles)",
		'style.cssText = ""; for (const name in styles)',
	],
	"writes all styles at once": [
		'for (const name in styles) if (styles[name]) style.setProperty(name, styles[name], "important");',
		'style.cssText = saved + ";" + Object.entries(styles).map(([name, value]) => value ? `${name}:${value} !important;` : "").join("");',
	],
	"restores through the attribute": [
		"style.cssText = saved;",
		'element.setAttribute("style", saved);',
	],
	"keeps a limit in shares": [
		'"max-width": styleOf(element).maxWidth.includes("%") && "none"',
		'"max-width": false',
	],
	"reads the limit before the test ends a transition": [
		"const free = () => ({",
		"const free = ((once) => () => once)({",
	],
	"keeps a minimum in shares": ['minWidth.includes("%") && "0"', "false"],
	"cannot widen an inline element": [
		'display === "inline" && "inline-block"',
		"false",
	],
	"tests while it shrinks": ['"flex-shrink": "0"', ""],
	"tests without the page as container": ['transform: "scale(1)",', ""],
	"tests with the minimum of the page": ['"min-width": "0",', ""],
};
/** When it may leave out a part of the test, and what comes of it. */
const TEST = {
	"never tests": ["element !== getRoot()", "false"],
	"tests the page itself": ["element !== getRoot()", "true"],
	"takes a width that nothing changes for free": [
		"if (fixedWidth !== undefined)",
		"if (fixedWidth)",
	],
	"trusts that an element still follows the page": [
		"isShort && isFollowing(measureIn(ANY_ROOM))",
		"isShort",
	],
	"never looks at a page without room": [
		"const least = measureIn(NO_ROOM);",
		"const least = width;",
	],
	"takes any width that changed for the page's": [
		"most > FILLS_PAGE && most !== width",
		"most !== width",
	],
	"takes a huge width of its own for the page's": ["&& most !== width", ""],
	"takes less than the page for all of it": ["900_000", "100"],
	"shortens the test beside animations": ["!isAnimated &&", ""],
	"forgets columns in Firefox": ['"mozInnerScreenX" in window', "false"],
	"forgets columns with a width": [".columns ===", ".columnCount ==="],
	"shortens the test in a page with transitions": [
		'`${transitionDuration}${transitionDelay}` === "0s0s" &&',
		"",
	],
	"forgets the delay of transitions": [
		'`${transitionDuration}${transitionDelay}` === "0s0s"',
		'transitionDuration === "0s"',
	],
	"shortens the test in a skipped area": [
		"!!element.checkVisibility?.({ contentVisibilityAuto: true })",
		"true",
	],
	"does not ask for areas that are skipped outside the window": [
		"{ contentVisibilityAuto: true }",
		"",
	],
	"turns the order of the widths around": [
		"const least = measureIn(NO_ROOM);",
		"const least = measureIn(ANY_ROOM);",
		"const most = measureIn(ANY_ROOM);",
		"const most = measureIn(NO_ROOM);",
	],
	"does the short test in the wrong order": [
		"if (isShort && isFollowing(measureIn(ANY_ROOM))) return undefined;",
		"const first = measureIn(ANY_ROOM); if (isShort && isFollowing(first)) return undefined;",
		"const most = measureIn(ANY_ROOM);",
		"const most = first;",
	],
	"returns the width it has": ["{ width: fixedWidth,", "{ width,"],
	"measures the height during the test": [
		"const { width } = boxOf(element);",
		"const { width, height } = boxOf(element);",
		"height: boxOf(element).height };",
		"height };",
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
