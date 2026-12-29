/**
 * @packageDocumentation
 * Content measurement for `initHost({ autoResize: true })`.
 */

/** How many growths may follow each other closely before they are doubted. */
const MAX_CLOSE_GROWTHS = 3;
/** How soon after a report the window's own resize can cause the next growth. */
const CLOSE_GROWTH_MS = 500;
/** How long doubted content must keep its height before it is first tested. */
const LOOP_TEST_DELAY_MS = 250;
/** How many tests in a row must find a loop, so that a coincidence is not one. */
const LOOP_TESTS = 3;
/** How many frames the consumer gets to resize the iframe during the test. */
const LOOP_TEST_FRAMES = 60;

/**
 * Reports the page's content height now and whenever it changes.
 *
 * @remarks
 * An eager iframe has no layout until the consumer reveals it, so a window
 * without a width is skipped: its height would be zero or measured at the wrong
 * width. An empty page is skipped too, so the iframe keeps its configured
 * height until there is content. A fractional height is rounded up, so the
 * iframe never clips its content.
 *
 * Content sized from the viewport, such as `min-height: 100vh` inside a body
 * margin, would grow with every report. After a few growths, each following a
 * resize closely, reports wait until the height has settled, which an animation
 * also reaches. One more report then tests it: content that grows in the same
 * frame as the window may be a loop. Other content can grow in that frame too,
 * above all in a page that is rarely drawn, such as a hidden tab. So the test is
 * repeated, each time sooner, which also tells regular growth apart, and
 * watching stops when every test found the same. A page hidden or emptied by
 * then is not reported, because an iframe without a height may never be drawn
 * again.
 *
 * A `ResizeObserver` runs only when the browser draws a frame. WebKit may draw
 * none for content added below the visible part of an iframe, above all when
 * the page has several, so each change to the document requests one. Changes
 * inside a shadow root or through the CSS object model are not seen.
 *
 * @param report - Sends one height in pixels; a height that failed is sent
 * again at the next observation
 * @returns A function that stops watching
 *
 * @internal
 */
export function watchContentHeight(
	report: (height: number) => Promise<unknown>,
): () => void {
	// The closures below stay together, because all of them share this state.
	const root = document.documentElement;
	let reported = 0;
	let reportedAt = 0;
	let doubted = 0;
	let windowHeight = 0;
	let closeGrowths = 0;
	let testing = false;
	let loopsFound = 0;
	let testDelay: ReturnType<typeof setTimeout> | undefined;
	let testFrame = 0;
	let changeFrame = 0;

	const measure = (): number => Math.ceil(root.getBoundingClientRect().height);
	const send = (height: number): void => {
		reported = height;
		doubted = 0;
		reportedAt = performance.now();
		report(height).catch(() => {
			if (reported === height) reported = 0;
		});
	};
	const observe = (): void => {
		if (testing || window.innerWidth === 0) return;
		const height = measure();
		if (height === 0 || height === reported || height === doubted) return;
		clearTimeout(testDelay);
		const followsResize =
			height > reported &&
			window.innerHeight !== windowHeight &&
			performance.now() - reportedAt < CLOSE_GROWTH_MS;
		windowHeight = window.innerHeight;
		closeGrowths = followsResize ? closeGrowths + 1 : 0;
		if (!followsResize) loopsFound = 0;
		if (closeGrowths <= MAX_CLOSE_GROWTHS) send(height);
		else {
			doubted = height;
			testDelay = setTimeout(
				testForLoop,
				LOOP_TEST_DELAY_MS / (loopsFound + 1),
			);
		}
	};
	const testForLoop = (): void => {
		const heightBefore = measure();
		if (window.innerWidth === 0 || heightBefore === 0) {
			// Hidden or emptied while it settled. A hidden page draws no frame, so
			// this measures it again once it is shown at the size it had.
			doubted = 0;
			closeGrowths = 0;
			testFrame = requestAnimationFrame(observe);
			return;
		}
		const windowBefore = window.innerHeight;
		let framesLeft = LOOP_TEST_FRAMES;
		const checkFrame = (): void => {
			const resized = window.innerHeight !== windowBefore;
			if (!resized && framesLeft-- > 0) {
				testFrame = requestAnimationFrame(checkFrame);
				return;
			}
			const follows = resized && measure() > heightBefore;
			loopsFound = follows ? loopsFound + 1 : 0;
			if (loopsFound === LOOP_TESTS) {
				stop();
				console.warn(
					"ForgeFrame autoResize stopped: the content's height follows the iframe's. Remove heights taken from the viewport, such as 100vh.",
				);
				return;
			}
			testing = false;
			if (!follows) closeGrowths = 0;
			observe();
		};
		testing = true;
		send(heightBefore);
		testFrame = requestAnimationFrame(checkFrame);
	};
	const observer = new ResizeObserver(observe);
	const changes = new MutationObserver(() => {
		changeFrame ||= requestAnimationFrame(() => {
			changeFrame = 0;
		});
	});
	const stop = (): void => {
		observer.disconnect();
		changes.disconnect();
		cancelAnimationFrame(changeFrame);
		clearTimeout(testDelay);
		cancelAnimationFrame(testFrame);
	};
	observer.observe(root);
	changes.observe(root, {
		attributes: true,
		characterData: true,
		childList: true,
		subtree: true,
	});

	return stop;
}
