/**
 * @packageDocumentation
 * Follows the content's size for `autoResize` in `initHost()`.
 */

import type { AutoResizeOptions } from "../../types/utility";
import {
	createPageKeeper,
	type MeasuredElement,
	measureNaturalSize,
	measureScrollBars,
	toFrameWidth,
} from "./content-size";

/** How many changes may follow each other closely before they are doubted. */
const MAX_CLOSE_CHANGES = 3;
/** How soon after a report the window's own resize can cause the next change. */
const CLOSE_CHANGE_MS = 500;
/** How long doubted content must keep its size before it is first tested. */
const LOOP_TEST_DELAY_MS = 250;
/** How many tests in a row must find a loop, so that a coincidence is not one. */
const LOOP_TESTS = 3;
/** How many frames the consumer gets to resize the iframe during the test. */
const LOOP_TEST_FRAMES = 60;
/** How long an applied size may take to reach this window, which is another process. */
const APPLY_MS = 200;
/** How long the followed element may be missing before a warning says so. */
const MISSING_ELEMENT_MS = 10_000;
/** How many measurements in a row may find nothing before they slow down. */
const MAX_IDLE_ROUNDS = 20;
/** How long the next one then waits. */
const IDLE_ROUND_MS = 500;
/** Events after which content can want another width in a box of the same size. */
const CONTENT_EVENTS = ["load", "transitionend", "animationend"];

/** The followed sides of a content size, in whole pixels. */
export interface ContentSize {
	width?: number;
	height?: number;
}

const isSameSize = (a: ContentSize | undefined, b: ContentSize): boolean =>
	a?.width === b.width && a?.height === b.height;

/**
 * Whether a size can be the answer to the window's own resize. Too large a
 * height only ever grows. A width can also go back and forth, between two
 * layouts that each want the other's width.
 */
const mayFollowWindow = (next: ContentSize, last: ContentSize): boolean =>
	(next.height ?? 0) > (last.height ?? 0) || next.width !== last.width;

/**
 * Reports the content's size now and whenever it changes.
 *
 * @remarks
 * An eager iframe has no layout until the consumer reveals it, so a window
 * without a width is skipped: its height would be zero or measured at the wrong
 * width. A side on which the content has no size is skipped too, so the iframe
 * keeps the size it has there until there is content. A fractional size is rounded up, so the
 * iframe never clips its content.
 *
 * Content sized from the viewport, such as `min-height: 100vh` inside a body
 * margin, would change with every report. After a few changes, each following a
 * resize closely, reports wait until the size has settled, which an animation
 * also reaches. One more report then tests it: content that changes in the same
 * frame as the window may be a loop. Other content can change in that frame too,
 * above all in a page that is rarely drawn, such as a hidden tab. So the test is
 * repeated, each time sooner, which also tells regular changes apart, and
 * watching stops when every test found the same. A page hidden or emptied by
 * then is not reported, because an iframe without a height may never be drawn
 * again.
 *
 * A `ResizeObserver` runs only when the browser draws a frame. WebKit may draw
 * none for content added below the visible part of an iframe, above all when
 * the page has several, so each change to the document requests one. That frame
 * also measures the natural width, which can change in a box that does not, and
 * looks up the followed element again. Changes inside a shadow root or through
 * the CSS object model are not seen. A frame in the page can answer a measurement
 * with another change, for ever. So measurements that keep finding the same size
 * become rare, until the page is quiet for a moment or the size changes.
 *
 * A scroll bar takes room from the content. It is counted only when it stays
 * after a report was applied: until then the iframe may just be too small. One
 * in an iframe that is large enough for the content also counts: something sticks
 * out of it, such as glyphs that are taller than their line.
 *
 * @param options - Which sides to follow, and of which element
 * @param report - Sends one size, and settles once the consumer applied it; a
 * size that failed is sent again at the next observation
 * @returns A function that stops watching
 *
 * @internal
 */
export function watchContentSize(
	options: AutoResizeOptions,
	report: (size: ContentSize) => Promise<unknown>,
): () => void {
	// The closures below stay together, because all of them share this state.
	const { height: followsHeight, width: followsWidth, element } = options;
	const root = document.documentElement;
	const listening = new AbortController();
	const page = followsWidth ? createPageKeeper(listening.signal) : undefined;
	let target: MeasuredElement | null = null;
	let reported: ContentSize = {};
	let reportedAt = 0;
	let doubted: ContentSize | undefined;
	let windowSize: ContentSize = {};
	let closeChanges = 0;
	let testing = false;
	let loopsFound = 0;
	/** A timer or a frame can be forgotten below, so `observe` checks this. */
	let stopped = false;
	/** The sides on which the page keeps the iframe smaller than reported. */
	let capped = { width: false, height: false };
	let testDelay: ReturnType<typeof setTimeout> | undefined;
	let limitCheck: ReturnType<typeof setTimeout> | undefined;
	let testFrame = 0;
	let changeFrame = 0;
	let changeDelay: ReturnType<typeof setTimeout> | undefined;
	let idleRounds = 0;
	let lastRoundAt = 0;

	const readWindow = (): ContentSize => ({
		...(followsWidth && { width: window.innerWidth }),
		...(followsHeight && { height: window.innerHeight }),
	});
	const findTarget = (): void => {
		const found =
			element === undefined
				? root
				: document.querySelector<MeasuredElement>(element);
		if (found === target) return;
		if (target && target !== root) observer.unobserve(target);
		target = found;
		if (!found) return;
		clearTimeout(missing);
		if (found !== root) observer.observe(found);
	};
	/** The size to report, or nothing while there is no content or no layout. */
	const measure = (): ContentSize | undefined => {
		findTarget();
		if (!target || window.innerWidth === 0) return undefined;
		const { height } = target.getBoundingClientRect();
		if (height === 0) return undefined;
		if (!page) return { height: Math.ceil(height) };
		const natural = measureNaturalSize(target, page);
		// The records of its own style changes would request another frame.
		changes.takeRecords();
		// An element that hears of those style changes may have stopped this.
		if (stopped) return undefined;
		const hasWidth = natural.width > 0;
		if (!hasWidth && !followsHeight) return undefined;
		const width = toFrameWidth(natural.width);
		const bars = measureScrollBars();
		// The iframe is large enough, and the bar alone may be what wraps the text.
		const sticksOut =
			bars.width > 0 &&
			window.innerWidth >= width &&
			window.innerHeight >= natural.height;
		const barStays =
			sticksOut ||
			!followsHeight ||
			capped.height ||
			getComputedStyle(root).overflowY === "scroll";
		return {
			...(hasWidth && { width: width + (barStays ? bars.width : 0) }),
			...(followsHeight && {
				height:
					Math.ceil(sticksOut ? natural.height : height) +
					(capped.width ? bars.height : 0),
			}),
		};
	};
	const checkLimits = (size: ContentSize): void => {
		if (reported !== size) return;
		capped = {
			width: window.innerWidth < (size.width ?? 0),
			height: window.innerHeight < (size.height ?? 0),
		};
		observe();
	};
	const send = (size: ContentSize): void => {
		reported = size;
		doubted = undefined;
		reportedAt = performance.now();
		report(size).then(
			() => {
				if (stopped || !followsWidth) return;
				clearTimeout(limitCheck);
				limitCheck = setTimeout(() => checkLimits(size), APPLY_MS);
			},
			() => {
				if (reported === size) reported = {};
			},
		);
	};
	const observe = (): void => {
		if (stopped || testing) return;
		const size = measure();
		if (!size || isSameSize(reported, size) || isSameSize(doubted, size))
			return;
		clearTimeout(testDelay);
		const followsResize =
			mayFollowWindow(size, reported) &&
			!isSameSize(windowSize, readWindow()) &&
			performance.now() - reportedAt < CLOSE_CHANGE_MS;
		windowSize = readWindow();
		closeChanges = followsResize ? closeChanges + 1 : 0;
		if (!followsResize) loopsFound = 0;
		if (closeChanges <= MAX_CLOSE_CHANGES) send(size);
		else {
			doubted = size;
			testDelay = setTimeout(
				testForLoop,
				LOOP_TEST_DELAY_MS / (loopsFound + 1),
			);
		}
	};
	const testForLoop = (): void => {
		const before = measure();
		if (!before) {
			// Hidden or emptied while it settled. A hidden page draws no frame, so
			// this measures it again once it is shown at the size it had.
			doubted = undefined;
			closeChanges = 0;
			testFrame = requestAnimationFrame(observe);
			return;
		}
		const windowBefore = readWindow();
		let framesLeft = LOOP_TEST_FRAMES;
		const checkFrame = (): void => {
			const resized = !isSameSize(windowBefore, readWindow());
			if (!resized && framesLeft-- > 0) {
				testFrame = requestAnimationFrame(checkFrame);
				return;
			}
			const after = resized && measure();
			const follows = after && mayFollowWindow(after, before);
			loopsFound = follows ? loopsFound + 1 : 0;
			if (loopsFound === LOOP_TESTS) {
				stop();
				console.warn(
					"ForgeFrame autoResize stopped: the content's size follows the iframe's. Remove sizes taken from the viewport, such as 100vh or 100vw.",
				);
				return;
			}
			testing = false;
			if (!follows) closeChanges = 0;
			observe();
		};
		testing = true;
		send(before);
		testFrame = requestAnimationFrame(checkFrame);
	};
	const observeInNextFrame = (): void => {
		changeDelay = undefined;
		changeFrame ||= requestAnimationFrame(() => {
			changeFrame = 0;
			if (!followsWidth && element === undefined) return;
			const before = reported;
			observe();
			const now = performance.now();
			const isIdle =
				reported === before && now - lastRoundAt < 2 * IDLE_ROUND_MS;
			idleRounds = isIdle ? idleRounds + 1 : 0;
			lastRoundAt = now;
		});
	};
	const requestObservation = (): void => {
		if (idleRounds < MAX_IDLE_ROUNDS) observeInNextFrame();
		else changeDelay ??= setTimeout(observeInNextFrame, IDLE_ROUND_MS);
	};
	const observer = new ResizeObserver(observe);
	const changes = new MutationObserver((records) => {
		const isChange = ({ target, attributeName, oldValue }: MutationRecord) =>
			!attributeName ||
			(target as Element).getAttribute(attributeName) !== oldValue;
		if (records.some(isChange)) requestObservation();
	});
	const missing = setTimeout(() => {
		if (!target)
			console.warn(
				`ForgeFrame autoResize found no element for "${element}". The iframe keeps its size until there is one.`,
			);
	}, MISSING_ELEMENT_MS);
	const stop = (): void => {
		stopped = true;
		listening.abort();
		observer.disconnect();
		changes.disconnect();
		cancelAnimationFrame(changeFrame);
		cancelAnimationFrame(testFrame);
		clearTimeout(changeDelay);
		clearTimeout(testDelay);
		clearTimeout(limitCheck);
		clearTimeout(missing);
	};
	observer.observe(root);
	changes.observe(root, {
		attributes: true,
		attributeOldValue: true,
		characterData: true,
		childList: true,
		subtree: true,
	});
	if (followsWidth) {
		const options = { capture: true, signal: listening.signal };
		for (const name of CONTENT_EVENTS)
			root.addEventListener(name, requestObservation, options);
		// Not `loadingdone`, which WebKit never sends. A font can also be loading
		// already, so that its `loading` event is gone.
		const observeWithFonts = (): void => {
			void document.fonts?.ready.then(() => {
				if (!stopped) requestObservation();
			});
		};
		document.fonts?.addEventListener("loading", observeWithFonts, options);
		observeWithFonts();
	}
	findTarget();

	return stop;
}
