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

/**
 * How many frames the browser may take to announce an animation that was put
 * back: Firefox starts it in one and ends it in the next. Not a time, because a
 * busy page can draw its next frame at any time.
 */
const ANNOUNCE_FRAMES = 2;

/** Elements that can scroll whatever their style says. */
const SCROLLS_ANYWAY = /^(body|input|select|textarea)$/;

type Position = [left: number, top: number];

/** Every scrolled element with its position, also in the shadow roots and frames a script can reach. */
function findScrolled(
	root: ParentNode,
	scrolled: [element: Element, position: Position][] = [],
): [element: Element, position: Position][] {
	// Only Chromium has this memory, unless a page made it up. There a style is read
	// faster than a scroll position, so it finds the few areas that can scroll by it.
	const isStyleFaster = "memory" in Object(window.performance);
	const elements = root.querySelectorAll("*");
	for (const element of elements) {
		// The style of an element that is not shown is not there yet. Asking for it can
		// download a font, which the page can hear of.
		if (
			!isStyleFaster ||
			!element.checkVisibility?.() ||
			getComputedStyle(element).overflowX !== "visible" ||
			element === elements[0] ||
			SCROLLS_ANYWAY.test(element.localName)
		) {
			const { scrollLeft, scrollTop } = element;
			if (scrollLeft || scrollTop)
				scrolled.push([element, [scrollLeft, scrollTop]]);
		}
		const inner =
			element.shadowRoot ?? (element as HTMLIFrameElement).contentDocument;
		if (inner) findScrolled(inner, scrolled);
	}
	return scrolled;
}

/** A CSS animation or transition; each has one of the two names. */
type StyleAnimation = Animation & {
	effect: KeyframeEffect | null;
	animationName?: string;
	transitionProperty?: string;
};

const listAnimations = (): StyleAnimation[] =>
	(document.getAnimations?.() ?? []) as StyleAnimation[];

/** What tells an animation or transition from the others of a page. */
const identify = ({
	effect,
	animationName,
	transitionProperty,
}: StyleAnimation) =>
	[
		effect?.target,
		effect?.pseudoElement,
		animationName ?? transitionProperty,
	] as const;

/**
 * Runs a measurement and puts back the animations it started again. A width that
 * is there for a moment can switch a container query, and with it the animations
 * and transitions in its rules.
 *
 * @returns The animations there were before, and those that had ended already,
 * which the browser announces again
 */
function keepAnimations(measure: () => void): {
	before: StyleAnimation[];
	ended: StyleAnimation[];
} {
	const before = listAnimations();
	const times = before.map(({ currentTime }) => currentTime);
	measure();
	// Asking each of many animations for these again would take longer.
	const identities = before.map(identify);
	const ended = listAnimations().filter((animation) => {
		if (before.includes(animation)) return false;
		const identity = identify(animation);
		const old = identities.findIndex((other) =>
			other.every((part, index) => part === identity[index]),
		);
		if (old < 0) animation.cancel();
		else if (animation.animationName)
			animation.currentTime = times[old] ?? null;
		// Reading this brings the styles up to date, which can start or end the animations
		// that come next, so it has to follow each change.
		return animation.playState === "finished";
	});
	return { before, ended };
}

/** Runs a measurement so that neither the user nor the page notices it. */
export interface PageKeeper {
	keep<T>(measure: () => T): T;
}

/**
 * Puts back the animations and the scroll positions that a measurement changed:
 * an element that is wide enough for its content for a moment loses its position.
 *
 * @remarks
 * Firefox and WebKit then announce a scroll that nobody can see. A page that
 * changes something in its scroll listener would be measured again for it, in
 * every frame. So an event is held back when the page has heard of that position
 * already. The end of an animation that had ended before is held back too.
 *
 * @param signal - Stops listening to the page
 */
export function createPageKeeper(signal: AbortSignal): PageKeeper {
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
	let { before, ended }: ReturnType<typeof keepAnimations> = {
		before: [],
		ended: [],
	};
	/** The frame waited for while the browser may still announce, or zero. */
	let frame = 0;
	const waitFrames = (count: number): void => {
		frame = requestAnimationFrame(() => {
			frame = 0;
			if (count > 1) waitFrames(count - 1);
		});
	};
	const onEnd = (event: Event): void => {
		const { target, elapsedTime, animationName, propertyName } =
			event as AnimationEvent & TransitionEvent;
		const isOld =
			event.type === "transitionend"
				? // Firefox ends a transition that never ran, instead of cancelling it.
					// One of the page's own can take no time too, after a delay.
					elapsedTime === 0 &&
					!before.some(
						(animation) =>
							animation.effect?.target === target &&
							animation.transitionProperty === propertyName,
					)
				: ended.some(
						(animation) =>
							animation.effect?.target === target &&
							animation.animationName === animationName,
					);
		if (isOld && frame) event.stopImmediatePropagation();
	};
	const options = { capture: true, signal };
	window.addEventListener("scroll", onScroll, options);
	window.addEventListener("animationend", onEnd, options);
	window.addEventListener("transitionend", onEnd, options);
	return {
		keep(measure) {
			const positions = findScrolled(document);
			let measured!: ReturnType<typeof measure>;
			const kept = keepAnimations(() => {
				measured = measure();
			});
			before = kept.before;
			// The ends of an earlier measurement can still be to come.
			const awaited = frame
				? ended.filter(({ playState }) => playState === "finished")
				: [];
			ended = [...awaited, ...kept.ended];
			cancelAnimationFrame(frame);
			waitFrames(ANNOUNCE_FRAMES);
			for (const [element, position] of positions) {
				if (isAt(element, position)) continue;
				const [left, top] = position;
				element.scrollTo({ left, top, behavior: "instant" });
				restored.add(element);
			}
			return measured;
		},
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
 * do not, because that width is the one being looked for. An element without
 * content has no width, and neither has a size container such as
 * `container-type: inline-size`, whose width never depends on its content.
 *
 * @remarks
 * This lays out all of the content up to four times: in no room, in any room, as wide
 * as it wants to be, and as it was. That takes most of the time, and none of them can
 * be left out, not even when the answer is already certain. Each can start animations
 * in a container query again, and browsers keep some of what they found for a width.
 * Both have a part in the size, and a query in a closed shadow root cannot be seen.
 */
export function measureNaturalSize(
	element: MeasuredElement,
	page: PageKeeper,
): { width: number; height: number } {
	return page.keep(() => {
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
