/**
 * @packageDocumentation
 * Watches a page enter and leave the browser's back/forward cache.
 */

/**
 * Reports when the browser keeps a page for the Back button and when it shows
 * that page again.
 *
 * @remarks
 * An ordinary load, reload or navigation reports nothing. The browser can
 * still discard a kept page, and then `onRestored` never runs. Neither
 * listener stops a browser from keeping the page, as an `unload` listener would.
 *
 * @param win - The window whose page is watched
 * @param onCached - The page is about to be suspended
 * @param onRestored - Receives the milliseconds the page was kept. The wall
 * clock measures them, because other clocks can stop while the device sleeps
 * @returns A function that stops watching
 * @internal
 */
export function watchPageCache(
	win: Window,
	onCached: () => void,
	onRestored: (cachedMs: number) => void,
): () => void {
	let cachedAt = Date.now();
	const onPageHide = (event: PageTransitionEvent): void => {
		if (!event.persisted) return;
		cachedAt = Date.now();
		onCached();
	};
	const onPageShow = (event: PageTransitionEvent): void => {
		// The user can set the clock back meanwhile.
		if (event.persisted) onRestored(Math.max(0, Date.now() - cachedAt));
	};
	win.addEventListener("pagehide", onPageHide);
	win.addEventListener("pageshow", onPageShow);
	return () => {
		win.removeEventListener("pagehide", onPageHide);
		win.removeEventListener("pageshow", onPageShow);
	};
}
