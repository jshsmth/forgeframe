/**
 * @packageDocumentation
 * Content measurement for `initHost({ autoResize: true })`.
 */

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
 * @param report - Sends one height in pixels; a height that failed is sent
 * again at the next observation
 * @returns A function that stops watching
 *
 * @internal
 */
export function watchContentHeight(
	report: (height: number) => Promise<unknown>,
): () => void {
	const root = document.documentElement;
	let reported = 0;
	const observer = new ResizeObserver(() => {
		if (window.innerWidth === 0) return;
		const height = Math.ceil(root.getBoundingClientRect().height);
		if (height === 0 || height === reported) return;
		reported = height;
		report(height).catch(() => {
			if (reported === height) reported = 0;
		});
	});
	observer.observe(root);
	return () => observer.disconnect();
}
