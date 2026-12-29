import type {
	Dimensions,
	IframeAttributes,
	IframeStyles,
} from "../types/utility";
import {
	assertIframeAttributeNames,
	encodeIframeAttribute,
	encodeIframeStyle,
} from "./iframe-configuration";
import { applyDimensions } from "./templates";

/**
 * Configuration for creating an iframe element before navigation.
 *
 * @internal
 */
interface IframeElementOptions {
	name: string;
	dimensions: Dimensions;
	attributes?: IframeAttributes;
	style?: IframeStyles;

	/**
	 * The sandbox attribute to write, as `resolveIframeSandbox` decided it, or
	 * `null` to write none.
	 */
	sandbox: string | null;
}

/**
 * Creates a configured iframe element without appending it or setting `src`.
 *
 * @internal
 */
export function createIframeElement(
	options: IframeElementOptions,
): HTMLIFrameElement {
	const { name, dimensions, attributes = {}, style = {}, sandbox } = options;
	assertIframeAttributeNames(attributes);
	const iframe = document.createElement("iframe");

	iframe.name = name;
	iframe.setAttribute("frameborder", "0");
	iframe.setAttribute("allowtransparency", "true");
	iframe.setAttribute("scrolling", "auto");

	applyDimensions(iframe, dimensions);
	applyAttributes(iframe, attributes);
	applyStyles(iframe, style);
	applySandbox(iframe, sandbox);

	return iframe;
}

/**
 * Destroys an iframe by clearing its source and removing it from the DOM.
 *
 * @remarks
 * This function performs a clean teardown of an iframe by first navigating
 * it to `about:blank` to stop any ongoing loading or scripts, then removing
 * it from its parent node. Any errors during cleanup are silently ignored
 * to ensure the cleanup process completes without throwing.
 *
 * @param iframe - The iframe element to destroy
 *
 * @internal
 */
export function destroyIframe(iframe: HTMLIFrameElement): void {
	try {
		iframe.src = "about:blank";
		iframe.parentNode?.removeChild(iframe);
	} catch {
		// Cleanup errors are expected for cross-origin iframes
	}
}

/** How often a mounted iframe is checked. */
const MOUNTED_POLL_MS = 1000;
/**
 * How often a detached iframe is checked, so a short reinsertion is seen.
 * Browsers slow this down in a background tab, so elapsed time is measured.
 */
const DETACHED_POLL_MS = 100;
/** How long an iframe may stay detached before it counts as removed. */
const REMOVAL_GRACE_MS = 1000;

/**
 * Reports once when an iframe has left the document for good.
 *
 * @remarks
 * Moving an iframe also removes it briefly, so it is reported only after it has
 * stayed detached for a second: one to about two seconds after its removal.
 * Polling also covers shadow roots and removed ancestors, which a
 * `MutationObserver` would have to track one by one.
 *
 * @param iframe - The iframe to watch
 * @param onRemoved - Called once, after watching has stopped
 * @returns A function that stops watching
 *
 * @internal
 */
export function watchIframeRemoval(
	iframe: HTMLIFrameElement,
	onRemoved: () => void,
): () => void {
	let timer: ReturnType<typeof setTimeout>;
	let detachedSince: number | null = null;

	const check = (): void => {
		if (iframe.isConnected) {
			detachedSince = null;
			timer = setTimeout(check, MOUNTED_POLL_MS);
		} else if (
			detachedSince !== null &&
			performance.now() - detachedSince >= REMOVAL_GRACE_MS
		) {
			onRemoved();
		} else {
			detachedSince ??= performance.now();
			timer = setTimeout(check, DETACHED_POLL_MS);
		}
	};
	timer = setTimeout(check, MOUNTED_POLL_MS);

	return () => clearTimeout(timer);
}

/**
 * Reports once when an iframe's page can be expected to load.
 *
 * @remarks
 * A browser requests a `loading="lazy"` page only when the iframe nears the
 * viewport, and does not say when. Such an iframe is reported when it comes
 * into view or its page has loaded, whichever is first. Both signals are
 * needed: coming into view covers a page that never answers, and `load` covers
 * a page the browser requested early, below the fold. Any other iframe is
 * reported at once, as is one opened by POST: a form ignores `loading`.
 *
 * On a page the browser prerenders, the wait starts when the visitor opens the
 * page: until then the browser holds back a cross-origin iframe. Its `load`
 * still counts, because a same-origin page can load earlier.
 *
 * @param iframe - The iframe to watch, after its navigation was requested
 * @param onLoading - Called at most once, after watching has stopped
 * @returns A function that stops watching
 *
 * @internal
 */
export function watchIframeLoading(
	iframe: HTMLIFrameElement,
	onLoading: () => void,
): () => void {
	const waitsForView =
		iframe.loading === "lazy" &&
		iframe.hasAttribute("src") &&
		typeof IntersectionObserver !== "undefined";
	// Only Chromium prerenders, so TypeScript's DOM types omit it.
	const { prerendering } = document as Document & { prerendering?: boolean };
	if (!waitsForView && !prerendering) {
		onLoading();
		return () => undefined;
	}

	let observer: IntersectionObserver | undefined;
	const report = (): void => {
		stop();
		onLoading();
	};
	const onLoad = (): void => {
		// The blank document an iframe starts with can fire `load` too.
		if (iframe.contentDocument?.URL !== "about:blank") report();
	};
	const waitForView = (): void => {
		if (!waitsForView) {
			report();
			return;
		}
		observer = new IntersectionObserver((entries) => {
			if (entries.some((entry) => entry.isIntersecting)) report();
		});
		observer.observe(iframe);
	};
	const stop = (): void => {
		observer?.disconnect();
		iframe.removeEventListener("load", onLoad);
		document.removeEventListener("prerenderingchange", waitForView);
	};

	iframe.addEventListener("load", onLoad);
	if (prerendering)
		document.addEventListener("prerenderingchange", waitForView);
	else waitForView();
	return stop;
}

/**
 * A configured inline `display` declaration.
 *
 * @internal
 */
export interface ConfiguredDisplay {
	/** The CSS value, or an empty string when none is configured. */
	value: string;

	/** The CSS priority: `"important"` or an empty string. */
	priority: string;
}

/**
 * Clears an inline `display` that leaves an iframe without a layout box.
 *
 * @remarks
 * `none` and `contents` never give an iframe a box. Other values, such as a
 * `var()` reference, are judged by their computed value, which exists only once
 * the iframe is attached. A value is kept when clearing it would not help,
 * because a stylesheet hides the iframe.
 *
 * @param iframe - The iframe element that needs a layout box
 *
 * @internal
 */
export function ensureIframeBox(iframe: HTMLIFrameElement): void {
	const { style } = iframe;
	const value = style.getPropertyValue("display");
	if (!value) return;
	if (value === "none" || value === "contents") {
		style.removeProperty("display");
		return;
	}

	const computed = getComputedStyle(iframe);
	if (computed.display !== "none") return;
	const priority = style.getPropertyPriority("display");
	style.removeProperty("display");
	// The computed style is live, so this reads the display without the value.
	if (computed.display === "none")
		style.setProperty("display", value, priority);
}

/**
 * Makes an iframe visible, restoring its configured `display`.
 *
 * @remarks
 * This function writes the configured `display` with its CSS priority and sets
 * `visibility` to `'visible'`. It clears the inline `display` (reverting to the
 * default) when none is configured, or when the configured value would leave the
 * iframe without a box, because an explicit show takes precedence over
 * configured concealment. Use this in conjunction with {@link hideIframe} to
 * toggle iframe visibility.
 *
 * @param iframe - The iframe element to show
 * @param configuredDisplay - The `display` the iframe was configured with
 *
 * @internal
 */
export function showIframe(
	iframe: HTMLIFrameElement,
	configuredDisplay?: ConfiguredDisplay | null,
): void {
	iframe.style.setProperty(
		"display",
		configuredDisplay?.value ?? "",
		configuredDisplay?.priority,
	);
	iframe.style.visibility = "visible";
	ensureIframeBox(iframe);
}

/**
 * Hides an iframe by setting display to none and visibility to hidden.
 *
 * @internal
 */
export function hideIframe(iframe: HTMLIFrameElement): void {
	iframe.style.display = "none";
	iframe.style.visibility = "hidden";
}

/**
 * Attempts to focus an iframe and its content window.
 *
 * @remarks
 * This function tries to focus both the iframe element itself and its
 * `contentWindow`. Cross-origin restrictions may prevent focusing the
 * content window, in which case errors are silently caught and ignored.
 *
 * @param iframe - The iframe element to focus
 *
 * @internal
 */
export function focusIframe(iframe: HTMLIFrameElement): void {
	try {
		iframe.focus();
		iframe.contentWindow?.focus();
	} catch {
		// Cross-origin focus might fail
	}
}

function applyStyles(iframe: HTMLIFrameElement, style: IframeStyles): void {
	for (const [key, value] of Object.entries(style)) {
		if (value === undefined) continue;

		const encoded = encodeIframeStyle(key, value);
		iframe.style.setProperty(encoded.property, encoded.value);
	}
}

/**
 * Applies HTML attributes to an iframe element. A `style` attribute follows
 * the inline styles already written, so the dimensions it does not set remain.
 *
 * @internal
 */
function applyAttributes(
	iframe: HTMLIFrameElement,
	attributes: IframeAttributes,
): void {
	for (const [key, value] of Object.entries(attributes)) {
		const encoded = encodeIframeAttribute(value);
		if (encoded === undefined) continue;
		if (key.toLowerCase() === "style") iframe.style.cssText += encoded;
		else iframe.setAttribute(key, encoded);
	}
}

/**
 * Writes the resolved sandbox attribute, or none for `null`.
 *
 * @internal
 */
function applySandbox(iframe: HTMLIFrameElement, sandbox: string | null): void {
	if (sandbox !== null) iframe.setAttribute("sandbox", sandbox);
}
