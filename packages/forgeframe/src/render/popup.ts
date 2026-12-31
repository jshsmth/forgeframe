import { ForgeFrameError } from "../errors";
import type { Dimensions, PopupFeatures } from "../types/utility";
import { normalizeDimensionToNumber } from "../utils/dimension";
import { getOpener, isWindowClosed } from "../window/helpers";
import { isForgeFrameWindow } from "../window/name-payload";
import { buildPopupFeatures, nextPopupPollInterval } from "./popup-layout";

export interface PopupOptions {
	url: string;

	/**
	 * The name/target for the popup window.
	 *
	 * @remarks
	 * This is used as the window name for `window.open()`. If a window with
	 * this name already exists, the URL will be loaded in that window.
	 */
	name: string;

	/**
	 * String dimension values will be parsed as integers (e.g., `'500px'` becomes `500`).
	 * If a dimension cannot be parsed, a default of 500 pixels is used.
	 */
	dimensions: Dimensions;

	/** Where the popup opens; a side that is left out is centered. */
	position?: PopupFeatures;
}

/**
 * Opens a popup window with the specified options.
 *
 * @throws ForgeFrameError `POPUP_BLOCKED` if the browser blocks the popup
 *
 * @internal
 */
export function openPopup(options: PopupOptions): Window {
	const { url, name, dimensions } = options;

	const width = normalizeDimensionToNumber(dimensions.width, 500);
	const height = normalizeDimensionToNumber(dimensions.height, 500);

	const features = buildPopupFeatures(width, height, window, options.position);

	const win = window.open(url, name, features);

	// The size says nothing: WebKit reports 0x0 until a new window is on screen.
	if (!win || isWindowClosed(win)) {
		throw new ForgeFrameError("POPUP_BLOCKED", "Popup blocked by browser");
	}

	return win;
}

/**
 * Checks that a popup the page opened itself can take a component.
 *
 * @remarks
 * The host answers its `opener`, so this page must have opened the window. It
 * must be blank, so that no page is replaced and loading content can be drawn.
 * A window that already carries a component's metadata belongs to another
 * instance.
 *
 * @param win - The supplied window; `null` when the browser blocked it
 * @returns The window, open and blank
 * @throws ForgeFrameError `POPUP_BLOCKED` for `null`, `CLOSED` for a closed
 * window, or `VALIDATION` for a window that cannot be used
 *
 * @internal
 */
export function requireBlankPopup(win: Window | null): Window {
	if (!win) {
		throw new ForgeFrameError("POPUP_BLOCKED", "Popup blocked by browser");
	}
	if (isWindowClosed(win)) {
		throw new ForgeFrameError(
			"CLOSED",
			"The popup passed to render() was closed before rendering started",
		);
	}
	if (
		!isBlankWindow(win) ||
		getOpener(win) !== window ||
		isForgeFrameWindow(win)
	) {
		throw new ForgeFrameError(
			"VALIDATION",
			"The window passed to render() must be a blank popup that this page opened with window.open() and that no other instance uses",
		);
	}
	return win;
}

/** Whether a window still shows the blank page it opened with. */
function isBlankWindow(win: Window): boolean {
	try {
		return win.location.href === "about:blank";
	} catch {
		// Another origin's page denies access
		return false;
	}
}

/**
 * Closes a popup window if it is still open.
 *
 * @remarks
 * WebKit can ignore `close()` while a popup that opened blank starts loading
 * its first URL, so that navigation is stopped first.
 *
 * @internal
 */
export function closePopup(win: Window): void {
	try {
		if (win.closed) return;
		stopPopupNavigation(win);
		win.close();
	} catch {
		// A same-origin host page can replace close() with one that throws
	}
}

/** Stops a popup that has not left its blank page yet. */
function stopPopupNavigation(win: Window): void {
	try {
		win.stop();
	} catch {
		// A popup that already shows another origin has nothing to stop
	}
}

/**
 * Brings a popup window to the foreground by focusing it.
 *
 * @internal
 */
export function focusPopup(win: Window): void {
	try {
		if (!win.closed) {
			win.focus();
		}
	} catch {
		// A same-origin host page can replace focus() with one that throws
	}
}

/**
 * Tells whether a popup must open at its URL instead of opening blank first.
 *
 * @remarks
 * When the consumer page sends `Cross-Origin-Opener-Policy:
 * same-origin-allow-popups`, WebKit disconnects a popup that navigates from a
 * blank page to another origin: it loses its `opener` and name, and reads as
 * closed. It also paints content drawn before the first response, which
 * Chromium does not, so only WebKit opens popups directly.
 *
 * @internal
 */
export function mustOpenPopupDirectly(): boolean {
	// Every WebKit browser reports this vendor, including all browsers on iOS.
	return navigator.vendor.startsWith("Apple");
}

/**
 * Returns the document of a popup that is still blank, for loading content.
 *
 * @returns `null` when the browser denies access to it
 *
 * @internal
 */
export function readBlankPopupDocument(win: Window): Document | null {
	try {
		return win.document;
	} catch {
		return null;
	}
}

/**
 * Loads a URL in a popup that opened blank.
 *
 * @remarks
 * Browsers replace the blank page's history entry without being asked. WebKit
 * sends no referrer after `location.replace()`, so the URL is assigned.
 *
 * @internal
 */
export function navigatePopup(win: Window, url: string): void {
	win.location.href = url;
}

/** Popup close polling starts fast to catch quick closes, then backs off. */
const INITIAL_POLL_MS = 100;
const MAX_POLL_MS = 500;
const POLL_BACKOFF = 1.5;

/**
 * Watches a popup window and invokes a callback when it closes.
 *
 * @remarks
 * Besides polling, it checks when this window gains focus, because a browser
 * can focus the opener as the popup closes. That event is not guaranteed, so
 * polling continues at its own pace whether or not focus events arrive.
 *
 * A popup that `Cross-Origin-Opener-Policy` disconnects from this page also
 * reads as closed.
 *
 * @param callback - Called once when the popup closes, after watching has stopped
 * @returns A cleanup function that stops watching when called
 *
 * @internal
 */
export function watchPopupClose(win: Window, callback: () => void): () => void {
	let currentInterval = INITIAL_POLL_MS;
	let timer: ReturnType<typeof setTimeout>;

	const stop = (): void => {
		clearTimeout(timer);
		window.removeEventListener("focus", reportIfClosed);
	};

	const reportIfClosed = (): boolean => {
		if (!isWindowClosed(win)) return false;
		stop();
		callback();
		return true;
	};

	const poll = (): void => {
		if (reportIfClosed()) return;

		currentInterval = nextPopupPollInterval(
			currentInterval,
			POLL_BACKOFF,
			MAX_POLL_MS,
		);
		timer = setTimeout(poll, currentInterval);
	};

	timer = setTimeout(poll, currentInterval);
	window.addEventListener("focus", reportIfClosed);

	return stop;
}

/**
 * Resizes a popup window to the specified dimensions.
 *
 * @remarks
 * Browsers deny access to another origin's window, so a cross-origin popup can
 * only resize itself. Browsers may also ignore an allowed request, which this
 * function cannot detect.
 *
 * Dimensions are those of the content area, as in {@link openPopup}, so the
 * window frame is added to them. Page zoom can make the content measure larger
 * than the window; the frame then counts as zero.
 *
 * If a dimension is not specified, the current window dimension is preserved.
 *
 * @returns `false` when the browser denied access to the window, otherwise `true`
 *
 * @internal
 */
export function resizePopup(win: Window, dimensions: Dimensions): boolean {
	try {
		const { outerWidth, outerHeight } = win;
		const frameWidth = Math.max(0, outerWidth - win.innerWidth);
		const frameHeight = Math.max(0, outerHeight - win.innerHeight);
		win.resizeTo(
			normalizeDimensionToNumber(dimensions.width, outerWidth - frameWidth) +
				frameWidth,
			normalizeDimensionToNumber(dimensions.height, outerHeight - frameHeight) +
				frameHeight,
		);
		return true;
	} catch {
		// Cross-origin windows deny resizeTo and outer dimensions.
		return false;
	}
}
