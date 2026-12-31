import type { OriginMatcher } from "../types/utility";
import { isOpaqueOrigin } from "../utils/origin";
import {
	compileWildcardOriginPattern,
	testRegExpStateless,
} from "../utils/origin-pattern";
import { isRegExp } from "../utils/realm-values";

/**
 * Gets the origin of the specified window.
 *
 * @param win - The window to get the origin from.
 * @returns The origin string (e.g., "https://example.com") or an empty string if cross-origin access is denied.
 *
 * @remarks
 * This function safely handles cross-origin windows by catching security exceptions
 * and returning an empty string instead of throwing.
 *
 * @internal
 */
export function getOrigin(win: Window): string {
	try {
		return win.location.origin;
	} catch {
		return "";
	}
}

/**
 * Checks if an origin matches a given pattern.
 *
 * @param pattern - The pattern to match against. Can be a string (exact match or `"*"` wildcard),
 *                  a RegExp, or an array of patterns.
 * @param origin - The origin string to test.
 * @returns `true` if the origin matches the pattern, `false` otherwise.
 *
 * @remarks
 * Pattern matching rules:
 * - No pattern matches an opaque (`"null"`) origin, because every opaque document serializes the same way
 * - `"*"` matches any other origin
 * - String patterns without wildcards require exact match
 * - String patterns with `*` use wildcard matching (for example, `'https://*.example.com'`)
 * - RegExp patterns are evaluated statelessly so global/sticky flags do not leak `lastIndex` across calls
 * - Array patterns return `true` if any element matches (OR logic)
 *
 * @example
 * ```typescript
 * // Wildcard - matches everything
 * matchOrigin('*', 'https://example.com'); // true
 *
 * // Exact match
 * matchOrigin('https://example.com', 'https://example.com'); // true
 *
 * // Wildcard string match
 * matchOrigin('https://*.example.com', 'https://sub.example.com'); // true
 *
 * // RegExp match, anchored at both ends
 * matchOrigin(/^https:\/\/[a-z0-9-]+\.example\.com$/, 'https://sub.example.com'); // true
 *
 * // Array of patterns
 * matchOrigin(['https://a.com', 'https://b.com'], 'https://b.com'); // true
 * ```
 *
 * @internal
 */
export function matchOrigin(pattern: OriginMatcher, origin: string): boolean {
	if (isOpaqueOrigin(origin)) return false;
	if (typeof pattern === "string") {
		const wildcardPattern = compileWildcardOriginPattern(pattern);
		if (wildcardPattern) {
			return testRegExpStateless(wildcardPattern, origin);
		}
		return pattern === origin;
	}

	if (isRegExp(pattern)) {
		return testRegExpStateless(pattern, origin);
	}

	return Array.isArray(pattern) && pattern.some((p) => matchOrigin(p, origin));
}

/**
 * Checks if a window is closed or inaccessible.
 *
 * @param win - The window to check, or `null`.
 * @returns `true` if the window is `null`, closed, or inaccessible; `false` otherwise.
 *
 * @remarks
 * This function safely handles cross-origin errors. If accessing the window's
 * `closed` property throws, the window is considered closed or inaccessible.
 *
 * @internal
 */
export function isWindowClosed(win: Window | null): boolean {
	if (!win) return true;

	try {
		return win.closed;
	} catch {
		return true;
	}
}

/**
 * Gets the opener window for a popup window.
 *
 * @param win - The popup window.
 * @returns The opener window, or `null` if not a popup or cross-origin access is denied.
 *
 * @remarks
 * The opener is the window that called `window.open()` to create this popup.
 * This function safely handles cross-origin errors.
 *
 * @internal
 */
export function getOpener(win: Window): Window | null {
	try {
		return win.opener;
	} catch {
		return null;
	}
}

/**
 * Gets the consumer window for an iframe (the embedding app).
 *
 * @param win - The iframe window.
 * @returns The consumer window, or `null` if not in an iframe or cross-origin access is denied.
 *
 * @remarks
 * Returns `null` if the window is the top-level window (i.e., `parent === self`).
 * This function safely handles cross-origin errors.
 *
 * @internal
 */
export function getConsumer(win: Window): Window | null {
	try {
		const parent = win.parent;
		if (parent && parent !== win) {
			return parent;
		}
		return null;
	} catch {
		return null;
	}
}

/**
 * Resolves once a window's document has focus, or after `timeoutMs`.
 *
 * @remarks
 * A focus request from another window can reach this document after it was
 * acknowledged, and some engines ignore `focus()` inside an unfocused
 * cross-origin frame. An iframe that still loads is not displayed: it can have
 * focus, but none of its elements can. Waiting lets the caller focus an element
 * afterwards.
 *
 * @param win - The window that should get focus
 * @param timeoutMs - How long to wait at most
 * @param needsLayout - Whether to wait for the window to be displayed too
 *
 * @internal
 */
export function waitForWindowFocus(
	win: Window & typeof globalThis,
	timeoutMs: number,
	needsLayout: boolean,
): Promise<void> {
	const { document } = win;
	let focused = document.hasFocus();
	const isReady = (): boolean =>
		focused && (!needsLayout || win.innerWidth > 0 || win.innerHeight > 0);
	// A hidden document cannot gain focus, so there is nothing to wait for.
	if (isReady() || document.visibilityState === "hidden")
		return Promise.resolve();
	return new Promise((resolve) => {
		const done = (): void => {
			win.removeEventListener("focus", onFocus);
			layout?.disconnect();
			clearTimeout(timer);
			resolve();
		};
		const check = (): void => {
			if (isReady()) done();
		};
		const onFocus = (): void => {
			focused = true;
			check();
		};
		const timer = setTimeout(done, timeoutMs);
		win.addEventListener("focus", onFocus);
		const layout =
			typeof win.ResizeObserver === "function"
				? new win.ResizeObserver(check)
				: undefined;
		layout?.observe(document.documentElement);
	});
}
