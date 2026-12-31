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

/** Both sides in whole pixels. One that is not followed, or has no size, is 0. */
type Size = Required<ContentSize>;

const NO_SIZE: Size = { width: 0, height: 0 };
/** Stands for the doubted size while a test runs. */
const TESTING: Size = { ...NO_SIZE };

/**
 * Compares two sizes. `NO_SIZE` as the first is only like itself, because content
 * can be 0 high.
 */
const isSameSize = (a: Size, b: Size): boolean =>
	a === b || (a !== NO_SIZE && a.width === b.width && a.height === b.height);

/**
 * Whether a size can be the answer to the window's own resize. Too large a
 * height only ever grows. A width can also go back and forth, between two
 * layouts that each want the other's width.
 */
const mayFollowWindow = (next: Size, last: Size): boolean =>
	next.height > last.height || next.width !== last.width;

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
	const { height: followsHeight, width: followsWidth, element } = options;
	const root = document.documentElement;
	const listening = new AbortController();
	const { signal } = listening;
	const page = followsWidth ? createPageKeeper(signal) : undefined;
	/** The tasks that wait for a time or a frame, each with what cancels it. */
	const waiting = new Map<() => void, () => void>();
	let target: MeasuredElement | null = null;
	let reported = NO_SIZE;
	let reportedAt = 0;
	/** The size that was answered last, which can be an older one than reported. */
	let applied = NO_SIZE;
	/** The sides on which the page keeps the iframe smaller than reported. */
	let capped = { width: false, height: false };
	/** A size that waits until it has settled, `TESTING`, or `NO_SIZE` for none. */
	let doubted = NO_SIZE;
	/** The window at the last new size. */
	let windowSize = NO_SIZE;
	let closeChanges = 0;
	let loopsFound = 0;
	let hasDelay = false;
	let idleRounds = 0;
	let lastRoundAt = 0;

	/** Runs a task after a time, or else in the next frame. It never waits twice. */
	const wait = (task: () => void, ms?: number) => {
		if (signal.aborted || waiting.has(task)) return;
		const run = () => {
			waiting.delete(task);
			task();
		};
		if (ms === undefined) {
			const id = requestAnimationFrame(run);
			waiting.set(task, () => cancelAnimationFrame(id));
		} else {
			const id = setTimeout(run, ms);
			waiting.set(task, () => clearTimeout(id));
		}
	};
	const readWindow = (): Size => ({
		width: followsWidth ? window.innerWidth : 0,
		height: followsHeight ? window.innerHeight : 0,
	});
	const warnOfMissing = () =>
		console.warn(
			`ForgeFrame autoResize found no element for "${element}". The iframe keeps its size until there is one.`,
		);
	const findTarget = () => {
		const found =
			element === undefined
				? root
				: document.querySelector<MeasuredElement>(element);
		if (found === target) return;
		if (target && target !== root) observer.unobserve(target);
		target = found;
		if (!found) return;
		waiting.get(warnOfMissing)?.();
		if (found !== root) observer.observe(found);
	};
	/** The size to report, or `NO_SIZE` while there is no content or no layout. */
	const measure = (): Size => {
		findTarget();
		if (!target || window.innerWidth === 0) return NO_SIZE;
		const { height } = target.getBoundingClientRect();
		if (height === 0) return NO_SIZE;
		if (!page) return { width: 0, height: Math.ceil(height) };
		const natural = measureNaturalSize(target, page);
		// The records of its own style changes would request another frame.
		changes.takeRecords();
		if (natural.width === 0 && !followsHeight) return NO_SIZE;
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
		const barHeight = capped.width ? bars.height : 0;
		return {
			width: natural.width && width + (barStays ? bars.width : 0),
			height: followsHeight
				? Math.ceil(sticksOut ? natural.height : height) + barHeight
				: 0,
		};
	};
	const send = (size: Size) => {
		const { width, height } = size;
		const checkLimits = () => {
			if (reported !== size || applied !== size) return;
			capped = {
				width: window.innerWidth < width,
				height: window.innerHeight < height,
			};
			observe();
		};
		reported = size;
		reportedAt = performance.now();
		doubted = NO_SIZE;
		// The iframe keeps the size it has on a side that is left out.
		report({ ...(width && { width }), ...(followsHeight && { height }) }).then(
			() => {
				applied = size;
				if (followsWidth) wait(checkLimits, APPLY_MS);
			},
			() => {
				if (reported === size) reported = NO_SIZE;
			},
		);
	};
	/** Reports a new size, or doubts it when it seems to follow the window. */
	const observe = () => {
		if (doubted === TESTING) return;
		const size = measure();
		const known = [NO_SIZE, reported, doubted];
		if (known.some((other) => isSameSize(other, size))) return;
		const windowNow = readWindow();
		const isClose =
			mayFollowWindow(size, reported) &&
			!isSameSize(windowSize, windowNow) &&
			performance.now() - reportedAt < CLOSE_CHANGE_MS;
		windowSize = windowNow;
		if (isClose) closeChanges++;
		else closeChanges = loopsFound = 0;
		if (closeChanges <= MAX_CLOSE_CHANGES) return send(size);
		doubted = size;
		const test = () => doubted === size && testDoubted();
		wait(test, LOOP_TEST_DELAY_MS / (loopsFound + 1));
	};
	/** Reports the doubted size after all, to see what the content does with it. */
	const testDoubted = () => {
		const size = measure();
		if (size === NO_SIZE) {
			// Hidden or emptied while it settled. A hidden page draws no frame, so
			// this measures it again once it is shown at the size it had. A function of
			// its own, because a frame from an earlier test may still be waiting.
			doubted = NO_SIZE;
			closeChanges = 0;
			wait(() => observe());
			return;
		}
		const windowNow = readWindow();
		send(size);
		doubted = TESTING;
		wait(() => checkTest(size, windowNow, LOOP_TEST_FRAMES));
	};
	/** Looks at the content in the frame that resizes the window, if one does. */
	const checkTest = (before: Size, windowBefore: Size, framesLeft: number) => {
		const isResized = !isSameSize(windowBefore, readWindow());
		if (!isResized && framesLeft > 0)
			return wait(() => checkTest(before, windowBefore, framesLeft - 1));
		const after = isResized ? measure() : NO_SIZE;
		if (after !== NO_SIZE && mayFollowWindow(after, before)) loopsFound++;
		else closeChanges = loopsFound = 0;
		doubted = NO_SIZE;
		if (loopsFound < LOOP_TESTS) return observe();
		stop();
		console.warn(
			"ForgeFrame autoResize stopped: the content's size follows the iframe's. Remove sizes taken from the viewport, such as 100vh or 100vw.",
		);
	};
	const lookAgain = () => {
		if (!followsWidth && element === undefined) return;
		const before = reported;
		observe();
		const now = performance.now();
		const isIdle = reported === before && now - lastRoundAt < 2 * IDLE_ROUND_MS;
		idleRounds = isIdle ? idleRounds + 1 : 0;
		lastRoundAt = now;
	};
	const lookSoon = () => {
		hasDelay = false;
		wait(lookAgain);
	};
	const requestObservation = () => {
		if (idleRounds < MAX_IDLE_ROUNDS) return lookSoon();
		// A function of its own, because a delay from before may still be waiting.
		if (!hasDelay) wait(() => lookSoon(), IDLE_ROUND_MS);
		hasDelay = true;
	};
	const stop = () => {
		listening.abort();
		observer.disconnect();
		changes.disconnect();
		for (const cancel of waiting.values()) cancel();
	};
	const observer = new ResizeObserver(observe);
	const changes = new MutationObserver((records) => {
		const isChange = ({ target, attributeName, oldValue }: MutationRecord) =>
			!attributeName ||
			(target as Element).getAttribute(attributeName) !== oldValue;
		if (records.some(isChange)) requestObservation();
	});
	observer.observe(root);
	changes.observe(root, {
		attributeOldValue: true,
		characterData: true,
		childList: true,
		subtree: true,
	});
	if (followsWidth) {
		const options = { capture: true, signal };
		for (const name of CONTENT_EVENTS)
			root.addEventListener(name, requestObservation, options);
		// Not `loadingdone`, which WebKit never sends. A font can also be loading
		// already, so that its `loading` event is gone.
		const observeWithFonts = () => {
			void document.fonts?.ready.then(requestObservation);
		};
		document.fonts?.addEventListener("loading", observeWithFonts, options);
		observeWithFonts();
	}
	wait(warnOfMissing, MISSING_ELEMENT_MS);
	findTarget();

	return stop;
}
