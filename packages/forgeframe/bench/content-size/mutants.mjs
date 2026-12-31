// biome-ignore-all lint/suspicious/noTemplateCurlyInString: these are pieces of source code
/**
 * Realistic mistakes to plant in `content-size.ts`: what a text in its source
 * becomes. A suite that does not notice one of them proves too little.
 */
const WALK = {
	"forgets inner trees": ["if (inner) findScrolled(inner);", ""],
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
	"lays out frames on a wide page": ["area.ownerDocument === document &&", ""],
	"forgets what WebKit moves back": ["restored.add(area);", ""],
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
		"if (!state) return false;",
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
	"lets an animation end twice": [
		'return animation.playState === "finished";',
		"return false;",
	],
	"lets a transition end that never ran": ["elapsedTime === 0", "false"],
	"hides ends for ever": ["performance.now() - endedAt < 100", "true"],
};
const STYLES = {
	"leaves an empty attribute": [
		'element.toggleAttribute("style", hadStyles);',
		"",
	],
	"loses to an important style": [
		'styles.replaceAll(";", "!important;")',
		"styles",
	],
	"forgets the styles of the page": ["`${saved};${styles", "`${styles"],
	"restores through the attribute": [
		"style.cssText = saved;",
		'element.setAttribute("style", saved);',
	],
	"keeps a limit in shares": [
		'styleOf(element).maxWidth.includes("%") ? "max-width:none;" : ""',
		'""',
	],
	"reads the limit before the test ends a transition": [
		"const free = (): string =>",
		"const free = ((once: string) => () => once)(",
		// A share is a share of the width that is being looked for.
		'"max-width:none;" : ""}`;',
		'"max-width:none;" : ""}`);',
	],
	"keeps a minimum in shares": [
		'minWidth.includes("%") ? "min-width:0;" : ""',
		'""',
	],
	"cannot widen an inline element": [
		'display === "inline" ? "display:inline-block;" : ""',
		'""',
	],
	"tests while it shrinks": ["flex-shrink:0;", ""],
	"tests without the page as container": ["transform:scale(1);", ""],
	"tests with the minimum of the page": [
		"min-width:0;max-width:none;tr",
		"max-width:none;tr",
	],
	"tests one width": ["if (least === most)", "if (least > 1)"],
	"skips an element without a width": ["width >= 0", "width > 0"],
};
/** What it may not skip the test for. */
const MEMORY = {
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
	"forgets that the width changed": [
		"const wasFixed = last === width;",
		"const wasFixed = (last as number) > 0;",
	],
	"forgets that the excess changed": [
		"(wasFixed || last === excess)",
		"(wasFixed || (last as number) < 1)",
	],
	"takes a fixed width for a part": [
		"least === most ? least : excess",
		"excess",
	],
	"forgets that a box changed": ["boxes === lastBoxes &&", ""],
	"forgets that an animation started": [
		"&& areCurrent(lastAnimations as StyleAnimation[])",
		"",
	],
	"forgets that the test starts animations": [
		"animations.push(animation);",
		"",
	],
	"trusts any box": ["PLAIN_BOXES.test(boxes) &&", ""],
	"trusts an element in a shadow root": ["(?=.*html)", ""],
	"trusts any name": ["(html|body|main|div|section|form) \\S+", "\\S* \\S+"],
	"trusts a slotted element": [
		'box.assignedSlot ? "" : box.localName',
		"box.localName",
	],
	"trusts a minimum of its content": [
		"( (none|auto|[\\d.px%]+))+( (block",
		"( (none|auto|max-content|min-content|[\\d.px%]+))+( (block",
	],
	"trusts a width that it gives up to a parent": [
		"wasFixed ? HAS_WIDTH",
		"wasFixed ? /^/",
	],
	"trusts an item that grows": [
		"/^\\S+ \\S+px .* 0 \\S+ auto /",
		"/^\\S+ \\S+px .* auto /",
	],
	"takes growing by 10 for not growing": [
		"/^\\S+ \\S+px .* 0 \\S+ auto /",
		"/^\\S+ \\S+px .*0 \\S+ auto /",
	],
	"trusts an item with a basis": [
		"/^\\S+ \\S+px .* 0 \\S+ auto /",
		"/^\\S+ \\S+px .* 0 \\S+ /",
	],
	"trusts a part of anything": ["HAS_WIDTH : TAKES_PART", "HAS_WIDTH : /^/"],
	"trusts a part of a row": [
		"(?=[hb]|.* block visible)\\S+ \\S+[o%] .* block .*\\n",
		"\\S+ \\S+[o%] .*\\n",
	],
	"trusts a box that clips": ["(?=[hb]|.* block visible)", ""],
	"trusts a width in a part": [
		")\\S+ \\S+[o%] .* block",
		")\\S+ \\S+ .* block",
	],
	...Object.fromEntries(
		"min-width max-width margin flex zoom display overflow position float columns column-span contain container content-visibility place-content place-self -webkit-line-clamp aspect-ratio offset-path rotate transform writing-mode box-sizing"
			.split(" ")
			.flatMap((name, index, names) =>
				/^(flex|display|overflow)$/.test(name) || index === names.length - 1
					? []
					: [
							[
								`forgets ${name}`,
								[`${name} ${names[index + 1]}`, names[index + 1]],
							],
						],
			),
	),
	"forgets border-width": ["border-width min-width", "min-width"],
	"forgets box-sizing": ["writing-mode box-sizing", "writing-mode"],
	"forgets flex": [
		"flex zoom",
		"zoom",
		"/^\\S+ \\S+px .* 0 \\S+ auto /",
		"/^\\S+ \\S+px /",
	],
	"forgets padding": ['${written?.get("padding")}', "0px"],
};
export const MUTANTS = { ...WALK, ...ANIMATIONS, ...STYLES, ...MEMORY };

/** The source with one mistake, or an error when its text is not there. */
export function plant(source, [from, to, ...more]) {
	const literal = from.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const pattern = new RegExp(literal.replace(/\s+/g, "\\s+"), "g");
	const found = source.match(pattern)?.length ?? 0;
	if (found !== 1) throw new Error(`Found ${found} times: ${from}`);
	const mistaken = source.replace(pattern, () => to.trim());
	return more.length > 0 ? plant(mistaken, more) : mistaken;
}
