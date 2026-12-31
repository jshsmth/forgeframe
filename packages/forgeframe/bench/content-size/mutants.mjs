// biome-ignore-all lint/suspicious/noTemplateCurlyInString: these are pieces of source code
/**
 * Realistic mistakes to plant in a version: what a text in its source becomes. A
 * suite that does not notice one of them proves too little.
 */
const SHARED = {
	"forgets inner trees": ["if (inner) findScrolled(inner, found);", ""],
	"forgets frames": [
		"(element as HTMLIFrameElement).contentDocument",
		"undefined",
	],
	"forgets shadow roots": ["element.shadowRoot ??", ""],
	"forgets sideways scrolling": [
		"if (scrollLeft || scrollTop)",
		"if (scrollTop)",
	],
	"forgets that the page scrolls": ["!element.parentElement ||", ""],
	"forgets text fields": ["body|input|select|textarea", "body"],
	"scrolls back smoothly": ['behavior: "instant"', 'behavior: "auto"'],
	"leaves new animations running": [
		"if (!old) animation.cancel();",
		"if (!old) return false;",
	],
	"leaves restarted animations at their start": [
		"else if (animation.animationName) animation.currentTime = times.get(old) ?? null;",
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
	"hides ends for ever": ["performance.now() - endedAt < ANNOUNCE_MS", "true"],
	"keeps listening": ["{ capture: true, signal }", "{ capture: true }"],
	"leaves an empty attribute": [
		`if (!hadStyles && element.hasAttribute("style"))
		element.removeAttribute("style");`,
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
		`"max-width":
				getComputedStyle(element).maxWidth.includes("%") && "none",`,
		"",
	],
	"keeps a minimum in shares": [
		`"min-width": minWidth.includes("%") && "0",`,
		"",
	],
	"cannot widen an inline element": [
		'display: display === "inline" && "inline-block",',
		"",
	],
};

const TEST = {
	"tests while it shrinks": ['"flex-shrink": "0",', ""],
	"tests without the page as container": ['transform: "translate(0)",', ""],
	"tests one width": [
		"return width === measureIn(ANY_ROOM) ? width : undefined;",
		"return width > 1 ? width : undefined;",
	],
};

const TEST_LOCK = {
	"tests while it shrinks": TEST["tests while it shrinks"],
	"tests without the page as container":
		TEST["tests without the page as container"],
	"tests one width": [
		"return width === widthIn(ANY_ROOM, element) && width;",
		"return width > 1 && width;",
	],
};
const DEDUCE = {
	"tests while it shrinks": ['{ "flex-shrink": "0" }', "{}"],
	"tests without the page as container":
		TEST["tests without the page as container"],
	"tests one width": TEST["tests one width"],
	"trusts a page with transitions": [
		"/[1-9]/.test(transitionDelay + transitionDuration) ||",
		"",
	],
	"trusts a page with a delay": ["transitionDelay +", ""],
	"trusts an element in a shadow root": ["|| !root.contains(element)", ""],
	"trusts any tag": ["PLAIN_TAG.test(box.localName) &&", ""],
	"trusts slotted elements": ["!box.assignedSlot &&", ""],
	"trusts negative margins": [
		'!(style.marginLeft + style.marginRight).includes("-") &&',
		"",
	],
	"trusts positions": ['"position float', '"float'],
	"trusts floats": ['"position float', '"position'],
	"trusts a box in a container query": [
		" container-type aspect-ratio",
		" aspect-ratio",
	],
	"trusts a ratio": [" aspect-ratio column-count", " column-count"],
	"trusts a number of columns": [" column-count column-width", " column-width"],
	"trusts a width of columns": [" column-width offset-path", " offset-path"],
	"trusts boxes on a path": [" offset-path rotate", " rotate"],
	"trusts scaled boxes": [" scale transform", " transform"],
	"trusts turned boxes": [" rotate scale", " scale"],
	"trusts transformed boxes": [" transform writing-mode", " writing-mode"],
	"trusts vertical text": [" writing-mode zoom", " zoom"],
	"trusts zoomed boxes": [" writing-mode zoom", " writing-mode"],
	"trusts only the element": ["box = box.parentElement", "box = null"],
	"trusts any parent": [
		"if (!(isPart || isSettled) || !isPlain(box, style)) return undefined;",
		"if (!isPlain(box, style)) return undefined;",
	],
	"stops at a fixed box": [
		"if (isSettled || box === root) continue;",
		"if (isSettled || box === root) break;",
	],
	"forgets a share as the limit": [
		'return isFixed && own.maxWidth.includes("%") ? undefined : isFixed;',
		"return isFixed;",
	],
	"forgets that a flex item grows": ['own.flexGrow === "0" &&', ""],
	"forgets the basis of a flex item": ['&& own.flexBasis === "auto"', ""],
	"forgets the minimum": ["&& parseFloat(minWidth) < content", ""],
	"forgets padding in the minimum": [
		"- parseFloat(own.paddingLeft) - parseFloat(own.paddingRight)",
		"",
	],
	"trusts the style over the box": [
		"Math.abs(parseFloat(width) - parseFloat(style.width)) < 0.02 &&",
		"",
	],
	"forgets shares of a fixed box": [
		'.some((value) => value.includes("%"))',
		".some(() => false)",
	],
	"trusts an animated width": ["box.getAnimations().length === 0", "true"],
	"takes a share for a fixed width": [
		"isFixed = PIXELS.test(width) &&",
		'isFixed = width !== "auto" &&',
	],
};

const SHARED_LOCK = {
	...SHARED,
	"keeps a limit in shares": [
		`"max-width": maxWidth.includes("%") && "none",`,
		"",
	],
	"returns the last size": SHARED["returns the last size"].map((text) =>
		text.replaceAll(": Size", ": { width: number; height: number }"),
	),
};
const LOCK = {
	...TEST_LOCK,
	"freezes turned boxes": [
		'style.transform + style.rotate + style.offsetPath !== "nonenonenone" ||',
		"",
	],
	"freezes columns": [
		'style.columnCount + style.columnWidth !== "autoauto"',
		"false",
	],
	"freezes what the page skips": ['contentVisibility === "visible" &&', ""],
	"freezes tables and inline boxes": [
		"/^(inline-)?(block|flex|grid)$|^flow-root$|^list-item$/.test(display) &&",
		"",
	],
	"freezes vertical text": ['writingMode === "horizontal-tb" &&', ""],
	"freezes in a page with transitions": [
		`!/[1-9]/.test(
			getComputedStyle(document.documentElement).transitionDuration,
		) &&`,
		"",
	],
	"freezes animations": [
		`!listAnimations().some(({ effect }) =>
			element.contains(effect?.target ?? null),
		)`,
		"true",
	],
	"frozen: takes empty content for the content": [
		"if (emptyInNone === fullInAny) return emptyInNone;",
		"if (emptyInNone === emptyInAny) return emptyInNone;",
	],
	"frozen: takes any difference for fluid": [
		"return fullInNone < emptyInAny ? false : undefined;",
		"return false;",
	],
	"frozen: has no large content": ["measure(ANY_ROOM);", 'measure("9px");'],
};

const OVERLAY = {
	...TEST,
	"overlays boxes in a container query": [
		'(box !== element && style.containerType !== "normal") ||',
		"",
	],
	"overlays columns": [
		'style.columnCount + style.columnWidth !== "autoauto" ||',
		"",
	],
	"overlays turned boxes": [
		'style.transform + style.rotate + style.offsetPath !== "nonenonenone" ||',
		"",
	],
	"overlays tables": ['style.display.startsWith("table") ||', ""],
	"overlays vertical text": ['style.writingMode !== "horizontal-tb"', "false"],
	"overlays a page with transitions": ["hasTransitions(root) ||", ""],
	"overlays an element with transitions": ["!isPlain(element) ||", ""],
	"overlay: leaves the animation": ["animation.cancel();\n	}", "}"],
	"overlay: loses to an important style": [
		"return isLaidOver ? measure() : undefined;",
		"return measure();",
	],
	"overlay: calls an equal width fluid": [
		"return least < most ?",
		"return least <= most ?",
	],
	"overlay: forgets the smallest width": [
		"max(${smallest}, min(size, ${width}))",
		"min(size, ${width})",
	],
	"overlay: forgets the largest width": [
		"min(${largest}, max(size, ${width}))",
		"max(size, ${width})",
	],
	"overlay: reads the content too early": [
		"most > current ? measureContent() : undefined",
		"{ width: most, height: element.getBoundingClientRect().height }",
	],
};

export const MUTANTS = {
	deduce: { ...SHARED, ...DEDUCE },
	lock: { ...SHARED_LOCK, ...LOCK },
	overlay: {
		...SHARED,
		...OVERLAY,
		"keeps a limit in shares": [
			`display: display === "inline" && "inline-block",
				"max-width": maxWidth.includes("%") && "none",`,
			'display: display === "inline" && "inline-block",',
		],
	},
};

/** The source with one mistake, or an error when its text is not there. */
export function plant(source, [from, to]) {
	const literal = from.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const pattern = new RegExp(literal.replace(/\s+/g, "\\s+"), "g");
	if (!pattern.test(source)) throw new Error(`Not in this version: ${from}`);
	return source.replace(pattern, () => to);
}
