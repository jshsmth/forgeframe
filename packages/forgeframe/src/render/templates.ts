import type { TemplateContext } from "../types/templates";
import type { Dimensions } from "../types/utility";
import { normalizeDimensionToCSS } from "../utils/dimension";

const SPINNER_STYLE_ID = "forgeframe-spinner-style";

function createSpinnerKeyframes(
	doc: Document,
	nonce?: string,
): HTMLStyleElement {
	const style = doc.createElement("style");
	if (nonce) {
		style.setAttribute("nonce", nonce);
	}
	style.textContent = `
    @keyframes forgeframe-spin {
      to { transform: rotate(360deg); }
    }
  `;
	return style;
}

function ensureSpinnerKeyframes(doc: Document, nonce?: string): void {
	const existing = doc.getElementById(SPINNER_STYLE_ID);
	if (existing) {
		// The property, because browsers blank the attribute under a header CSP.
		if (!nonce || existing.nonce === nonce) {
			return;
		}
		existing.remove();
	}

	const style = createSpinnerKeyframes(doc, nonce);
	style.id = SPINNER_STYLE_ID;
	(doc.head ?? doc.documentElement).appendChild(style);
}

/**
 * Creates the default container element for ForgeFrame components.
 *
 * @remarks
 * The relative position lets a prerender overlay cover it.
 *
 * @internal
 */
export function defaultContainerTemplate<P>(
	ctx: TemplateContext<P>,
): HTMLElement {
	const { doc, dimensions, uid, tag } = ctx;

	const container = doc.createElement("div");
	container.id = `forgeframe-container-${uid}`;
	container.setAttribute("data-forgeframe-tag", tag);

	Object.assign(container.style, {
		display: "inline-block",
		position: "relative",
		width: normalizeDimensionToCSS(dimensions.width),
		height: normalizeDimensionToCSS(dimensions.height),
		overflow: "hidden",
		// An inherited indent would push the iframe out of view.
		textIndent: "0",
	});

	return container;
}

/**
 * Creates the default prerender template showing a loading spinner.
 *
 * @internal
 */
export function defaultPrerenderTemplate<P>(
	ctx: TemplateContext<P>,
): HTMLElement {
	const { doc, container, dimensions, cspNonce } = ctx;

	const wrapper = doc.createElement("div");
	Object.assign(wrapper.style, {
		display: "flex",
		alignItems: "center",
		justifyContent: "center",
		width: normalizeDimensionToCSS(dimensions.width),
		height: normalizeDimensionToCSS(dimensions.height),
		backgroundColor: "#f5f5f5",
		position: "absolute",
		top: "0",
		left: "0",
		zIndex: "100",
	});

	const spinner = doc.createElement("div");
	Object.assign(spinner.style, {
		width: "40px",
		height: "40px",
		border: "3px solid #e0e0e0",
		borderTopColor: "#3498db",
		borderRadius: "50%",
		animation: "forgeframe-spin 1s linear infinite",
	});

	wrapper.appendChild(spinner);

	// Chromium and Firefox do not look up the page's keyframes from inside a
	// shadow root. There they go with the loader, and are removed with it.
	if (container.getRootNode().nodeType === Node.DOCUMENT_FRAGMENT_NODE)
		wrapper.appendChild(createSpinnerKeyframes(doc, cspNonce));
	else ensureSpinnerKeyframes(doc, cspNonce);

	return wrapper;
}

/**
 * Applies width and height dimensions to an HTML element.
 *
 * @remarks
 * Only dimensions that are defined will be applied.
 *
 * @internal
 */
export function applyDimensions(
	element: HTMLElement,
	dimensions: Dimensions,
): void {
	if (dimensions.width !== undefined) {
		element.style.width = normalizeDimensionToCSS(dimensions.width);
	}
	if (dimensions.height !== undefined) {
		element.style.height = normalizeDimensionToCSS(dimensions.height);
	}
}

/**
 * Fades an element in. Uses `setTimeout` rather than `transitionend`, which
 * behaves less predictably across browsers.
 *
 * The starting opacity is applied with no transition active. Otherwise an
 * element that already has layout would start a transition towards 0, which the
 * final opacity reverses at once, so the element would pop in.
 */
function fadeIn(element: HTMLElement, duration: number): Promise<void> {
	// "none" also overrides a transition from the page's stylesheet.
	element.style.transition = "none";
	element.style.opacity = "0";

	// Force reflow
	void element.offsetHeight;

	element.style.transition = `opacity ${duration}ms ease-in`;
	element.style.opacity = "1";

	return waitForFade(duration);
}

/** Fades an element out, timed as {@link fadeIn}; the caller removes it. */
function fadeOut(element: HTMLElement, duration: number): Promise<void> {
	element.style.transition = `opacity ${duration}ms ease-out`;
	element.style.opacity = "0";

	return waitForFade(duration);
}

/** Waits as long as a fade takes, without changing any style. */
function waitForFade(duration: number): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, duration);
	});
}

/**
 * Swaps the prerender placeholder with the actual content using fade animations.
 *
 * @remarks
 * Content that an explicit show already revealed keeps its opacity, because
 * fading it in would make it blink; the swap still waits for the same duration.
 *
 * @param shouldShow - Checks the latest explicit visibility request after loading fades
 * @param fadeDuration - Milliseconds each fade takes
 *
 * @internal
 */
export async function swapPrerenderContent(
	prerenderElement: HTMLElement | null,
	actualElement: HTMLElement,
	shouldShow: () => boolean,
	fadeDuration: number,
): Promise<void> {
	if (prerenderElement) {
		await fadeOut(prerenderElement, fadeDuration);
		prerenderElement.remove();
	}

	if (!shouldShow()) return;
	// Both properties, because a template can make a frame visible that still has
	// `display: none`; only a show clears both.
	const alreadyShown =
		actualElement.style.visibility === "visible" &&
		actualElement.style.display !== "none";
	actualElement.style.display = "";
	actualElement.style.visibility = "visible";

	if (alreadyShown) {
		await waitForFade(fadeDuration);
		return;
	}
	await fadeIn(actualElement, fadeDuration);
}
