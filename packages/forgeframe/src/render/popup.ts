import { ForgeFrameError } from "../errors";
import type { Dimensions } from "../types/utility";
import { normalizeDimensionToNumber } from "../utils/dimension";
import { buildPopupFeatures, nextPopupPollInterval } from "./popup-layout";

/**
 * Configuration options for opening a popup window.
 *
 * @internal
 */
export interface PopupOptions {
	/**
	 * The URL to load in the popup window.
	 */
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
	 * The dimensions for the popup window.
	 *
	 * @remarks
	 * String dimension values will be parsed as integers (e.g., `'500px'` becomes `500`).
	 * If a dimension cannot be parsed, a default of 500 pixels is used.
	 */
	dimensions: Dimensions;
}

/**
 * Opens a popup window centered on the screen with the specified options.
 *
 * @remarks
 * This function creates a popup window using `window.open()` with sensible
 * defaults for security and usability:
 * - The popup is centered relative to the parent window
 * - The location bar is always shown (required for security)
 * - The popup is resizable and has scrollbars
 * - Menu bar, toolbar, and status bar are hidden
 *
 * If the popup is blocked by the browser (e.g., due to popup blockers or
 * lack of user interaction), a `ForgeFrameError` with code `POPUP_BLOCKED`
 * is thrown.
 *
 * @param options - Configuration options for the popup
 * @returns The opened Window object
 * @throws ForgeFrameError `POPUP_BLOCKED` if the browser blocks the popup
 *
 * @example
 * ```typescript
 * // Open a popup for authentication
 * try {
 *   const authPopup = openPopup({
 *     url: 'https://auth.example.com/login',
 *     name: 'auth-popup',
 *     dimensions: { width: 500, height: 600 }
 *   });
 *
 *   // Watch for the popup to close
 *   watchPopupClose(authPopup, () => {
 *     console.log('Authentication completed');
 *   });
 * } catch (error) {
 *   if (error instanceof ForgeFrameError && error.code === 'POPUP_BLOCKED') {
 *     // Handle blocked popup
 *   }
 * }
 * ```
 *
 * @internal
 */
export function openPopup(options: PopupOptions): Window {
	const { url, name, dimensions } = options;

	const width = normalizeDimensionToNumber(dimensions.width, 500);
	const height = normalizeDimensionToNumber(dimensions.height, 500);

	const features = buildPopupFeatures(width, height, window);

	const win = window.open(url, name, features);

	if (!win || isPopupBlocked(win)) {
		// A window that only looked blocked must not stay open and untracked.
		if (win) closePopup(win);
		throw new ForgeFrameError("POPUP_BLOCKED", "Popup blocked by browser");
	}

	return win;
}

/**
 * Closes a popup window if it is still open.
 *
 * @remarks
 * This function safely closes a popup window by first checking if it is
 * already closed. Any errors during the close operation (e.g., due to
 * cross-origin restrictions) are silently ignored.
 *
 * @param win - The popup Window object to close
 *
 * @example
 * ```typescript
 * const popup = openPopup({ ... });
 * // Later, when done:
 * closePopup(popup);
 * ```
 *
 * @internal
 */
export function closePopup(win: Window): void {
	try {
		if (!win.closed) {
			win.close();
		}
	} catch {
		// Close may fail cross-origin
	}
}

/**
 * Brings a popup window to the foreground by focusing it.
 *
 * @remarks
 * This function attempts to focus a popup window if it is still open.
 * Any errors during the focus operation are silently ignored, as some
 * browsers may restrict focusing windows in certain contexts.
 *
 * @param win - The popup Window object to focus
 *
 * @example
 * ```typescript
 * // Refocus the popup when user clicks a button
 * button.addEventListener('click', () => {
 *   focusPopup(popup);
 * });
 * ```
 *
 * @internal
 */
export function focusPopup(win: Window): void {
	try {
		if (!win.closed) {
			win.focus();
		}
	} catch {
		// Focus may fail cross-origin
	}
}

/**
 * Checks if a window returned by `window.open()` was blocked by the browser.
 *
 * @remarks
 * A `null` reference is checked by the caller. For a returned window, this
 * function uses two heuristics:
 * - Attempting to access properties on a blocked popup throws an error
 * - Some browsers return a window with zero dimensions when blocked
 *
 * @param win - The Window object returned by `window.open()`
 * @returns `true` if the popup appears to be blocked, `false` otherwise
 *
 * @internal
 */
function isPopupBlocked(win: Window): boolean {
	try {
		// Try to access a property - blocked popups throw errors
		if (win.closed) return true;

		// Some browsers return a window that's not really usable
		if (win.innerHeight === 0 || win.innerWidth === 0) return true;

		return false;
	} catch {
		return true;
	}
}

/**
 * Watches a popup window and invokes a callback when it closes.
 *
 * @remarks
 * This function polls the popup window's `closed` property using exponential
 * backoff - starting with fast checks and slowing down over time. This approach
 * catches quick closes immediately while reducing CPU usage for long-running popups.
 *
 * If the window becomes inaccessible (e.g., due to navigation to a different
 * origin), the callback is also invoked and polling stops.
 *
 * @param win - The popup Window object to watch
 * @param callback - Function to call when the popup closes
 * @param options - Optional configuration for polling intervals
 * @returns A cleanup function that stops watching when called
 *
 * @example
 * ```typescript
 * const popup = openPopup({ ... });
 *
 * const stopWatching = watchPopupClose(popup, () => {
 *   console.log('Popup was closed');
 *   // Handle post-close logic (e.g., check authentication state)
 * });
 *
 * // Optionally stop watching early
 * stopWatching();
 * ```
 *
 * @internal
 */
export function watchPopupClose(
	win: Window,
	callback: () => void,
	options: {
		initialInterval?: number;
		maxInterval?: number;
		multiplier?: number;
	} = {},
): () => void {
	const {
		initialInterval = 100, // Start fast to catch quick closes
		maxInterval = 2000, // Cap at 2 seconds
		multiplier = 1.5, // Exponential backoff multiplier
	} = options;

	let currentInterval = initialInterval;
	let timer: ReturnType<typeof setTimeout>;
	let stopped = false;

	const invokeCallback = (): void => {
		try {
			callback();
		} catch (err) {
			console.error("Error in popup close callback:", err);
		}
	};

	const check = (): void => {
		if (stopped) return;

		try {
			if (win.closed) {
				invokeCallback();
				return;
			}
		} catch {
			// Window might be inaccessible (cross-origin navigation)
			invokeCallback();
			return;
		}

		// Schedule next check with exponential backoff
		currentInterval = nextPopupPollInterval(
			currentInterval,
			multiplier,
			maxInterval,
		);
		timer = setTimeout(check, currentInterval);
	};

	timer = setTimeout(check, currentInterval);

	return () => {
		stopped = true;
		clearTimeout(timer);
	};
}

/**
 * Resizes a popup window to the specified dimensions.
 *
 * @remarks
 * This function attempts to resize the popup window using `window.resizeTo()`.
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
 * @param win - The popup Window object to resize
 * @param dimensions - The new dimensions for the popup
 * @returns `false` when the browser denied access to the window, otherwise `true`
 *
 * @example
 * ```typescript
 * resizePopup(popup, { width: 800, height: 600 });
 * ```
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
