/**
 * @packageDocumentation
 * Measures how large the content of the host page wants to be.
 *
 * @remarks
 * A page is as wide as its iframe, so its width says nothing about the content.
 * The natural width is measured by changing a few inline styles for a moment.
 * They are put back before the script ends, so nothing of it is ever drawn.
 */

/** An element with inline styles, HTML or SVG. */
export type MeasuredElement = Element & ElementCSSInlineStyle;

/** Widths that no container has, to tell whether a width depends on it. */
const NO_ROOM = "1px";
const ANY_ROOM = "1000000px";

/** Every element below `root`, also in the shadow roots a script can reach. */
function* elementsIn(root: ParentNode): Generator<Element> {
	for (const element of root.querySelectorAll("*")) {
		yield element;
		if (element.shadowRoot) yield* elementsIn(element.shadowRoot);
	}
}

/** Runs a measurement that does not move anything the user has scrolled. */
export interface ScrollKeeper {
	keep<T>(measure: () => T): T;
	stop(): void;
}

/**
 * Puts back the scroll positions that a measurement changed: an element that is
 * wide enough for its content for a moment loses its position.
 *
 * @remarks
 * Firefox and WebKit then announce a scroll that nobody can see. A page that
 * changes something in its scroll listener would be measured again for it, in
 * every frame. So an event is held back when the page has heard of that position
 * already.
 */
export function createScrollKeeper(): ScrollKeeper {
	type Position = [left: number, top: number];
	const restored = new WeakSet<Element>();
	const announced = new WeakMap<Element, Position>();
	const isAt = (element: Element, position: Position | undefined): boolean =>
		element.scrollLeft === position?.[0] && element.scrollTop === position[1];
	const onScroll = (event: Event): void => {
		const element =
			event.target === document ? document.scrollingElement : event.target;
		if (!(element instanceof Element)) return;
		if (restored.delete(element) && isAt(element, announced.get(element)))
			event.stopImmediatePropagation();
		announced.set(element, [element.scrollLeft, element.scrollTop]);
	};
	window.addEventListener("scroll", onScroll, true);
	return {
		keep(measure) {
			const positions: [element: Element, position: Position][] = [];
			for (const element of elementsIn(document)) {
				const { scrollLeft, scrollTop } = element;
				if (scrollLeft || scrollTop)
					positions.push([element, [scrollLeft, scrollTop]]);
			}
			const measured = measure();
			for (const [element, position] of positions) {
				if (isAt(element, position)) continue;
				const [left, top] = position;
				element.scrollTo({ left, top, behavior: "instant" });
				restored.add(element);
			}
			return measured;
		},
		stop: () => window.removeEventListener("scroll", onScroll, true),
	};
}

/** Runs `measure` with these styles on the element, and then takes them off. */
function withStyles<T>(
	element: MeasuredElement,
	styles: Record<string, string | false>,
	measure: () => T,
): T {
	const { style } = element;
	const hadStyles = element.hasAttribute("style");
	const saved = style.cssText;
	for (const [name, value] of Object.entries(styles))
		if (value) style.setProperty(name, value, "important");
	const measured = measure();
	// A strict content security policy blocks the attribute, but not this.
	style.cssText = saved;
	// Chromium removes the attribute only once it has written it, as reading does.
	if (!hadStyles && element.hasAttribute("style"))
		element.removeAttribute("style");
	return measured;
}

const widthOf = (element: Element): number =>
	element.getBoundingClientRect().width;

/**
 * The element's width when it does not depend on the room around it, such as
 * `width: 400px`, its own or its parent's.
 */
function readFixedWidth(element: MeasuredElement): number | undefined {
	const { maxWidth } = getComputedStyle(element);
	const measureIn = (width: string) =>
		withStyles(
			document.documentElement,
			{
				width,
				"min-width": "0",
				"max-width": "none",
				// Makes the page the container of fixed elements too.
				transform: "translate(0)",
			},
			() => widthOf(element),
		);
	return withStyles(
		element,
		{
			"transition-property": "none",
			"flex-shrink": "0",
			"max-width": maxWidth.includes("%") && "none",
		},
		() => {
			const width = measureIn(NO_ROOM);
			return width === measureIn(ANY_ROOM) ? width : undefined;
		},
	);
}

/**
 * Measures the size that the element has when nothing limits its width. Limits in
 * pixels, such as `max-width: 600px`, still apply. Shares of the width around it
 * do not, because that width is the one being looked for.
 */
export function measureNaturalSize(
	element: MeasuredElement,
	scroll: ScrollKeeper,
): { width: number; height: number } {
	return scroll.keep(() => {
		const fixed =
			element === document.documentElement
				? undefined
				: readFixedWidth(element);
		if (fixed !== undefined)
			return { width: fixed, height: element.getBoundingClientRect().height };
		const { display, maxWidth, minWidth } = getComputedStyle(element);
		return withStyles(
			element,
			{
				"transition-property": "none",
				width: "max-content",
				display: display === "inline" && "inline-block",
				"max-width": maxWidth.includes("%") && "none",
				"min-width": minWidth.includes("%") && "0",
			},
			() => element.getBoundingClientRect(),
		);
	});
}

/**
 * The whole pixels that an iframe needs to give its content this width. When the
 * page is zoomed, an edge can move by a pixel of the screen, so that much is
 * added: text that misses a fraction of a pixel wraps.
 */
export function toFrameWidth(width: number): number {
	const { devicePixelRatio } = window;
	return Math.ceil(
		Number.isInteger(devicePixelRatio) ? width : width + 1 / devicePixelRatio,
	);
}

/** The space that the page's own scroll bars take from the window. */
export function measureScrollBars(): { width: number; height: number } {
	const { clientWidth, clientHeight } = document.documentElement;
	// Without a doctype these are the sizes of the content instead.
	if (document.compatMode !== "CSS1Compat") return { width: 0, height: 0 };
	return {
		width: Math.max(0, window.innerWidth - clientWidth),
		height: Math.max(0, window.innerHeight - clientHeight),
	};
}
