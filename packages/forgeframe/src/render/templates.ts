import type { TemplateContext } from "../types/templates";
import type { Dimensions } from "../types/utility";
import { normalizeDimensionToCSS } from "../utils/dimension";
import { FADE_DURATION_MS } from "./fade-duration";

const SPINNER_STYLE_ID = "forgeframe-spinner-style";

function ensureSpinnerKeyframes(doc: Document, nonce?: string): void {
	const existing = doc.getElementById(SPINNER_STYLE_ID);
	if (existing) {
		// The property, because browsers blank the attribute under a header CSP.
		if (!nonce || existing.nonce === nonce) {
			return;
		}
		existing.remove();
	}

	const style = doc.createElement("style");
	style.id = SPINNER_STYLE_ID;
	if (nonce) {
		style.setAttribute("nonce", nonce);
	}
	style.textContent = `
    @keyframes forgeframe-spin {
      to { transform: rotate(360deg); }
    }
  `;

	(doc.head ?? doc.documentElement).appendChild(style);
}

/**
 * Creates the default container element for ForgeFrame components.
 *
 * @remarks
 * This template creates a wrapper `<div>` element that holds the iframe or
 * popup content. The container is styled as an inline-block with relative
 * positioning to support absolute positioning of child elements like
 * prerender overlays.
 *
 * The container includes:
 * - A unique ID based on the component's UID
 * - A `data-forgeframe-tag` attribute for identification
 * - Base styles for dimensions and overflow handling
 *
 * @typeParam P - The props type for the component
 * @param ctx - The template context containing document, dimensions, and metadata
 * @returns The created container HTMLElement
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
	});

	return container;
}

/**
 * Creates the default prerender template showing a loading spinner.
 *
 * @remarks
 * This template creates an overlay element displayed while the actual
 * component content is loading. It includes:
 * - A centered wrapper with a light gray background
 * - An animated spinning loader
 * - CSS keyframes for the spin animation
 *
 * The overlay uses absolute positioning to cover the container and
 * a high z-index to appear above other content.
 *
 * If a CSP (Content Security Policy) nonce is provided, it will be
 * applied to the inline style element to comply with security policies.
 *
 * @typeParam P - The props type for the component
 * @param ctx - The template context with optional CSP nonce
 * @returns The created prerender overlay HTMLElement
 *
 * @internal
 */
export function defaultPrerenderTemplate<P>(
	ctx: TemplateContext<P>,
): HTMLElement {
	const { doc, dimensions, cspNonce } = ctx;
	ensureSpinnerKeyframes(doc, cspNonce);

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

	return wrapper;
}

/**
 * Applies width and height dimensions to an HTML element.
 *
 * @remarks
 * Only dimensions that are defined will be applied. Numeric values are
 * automatically converted to pixel strings. This function can be used
 * to resize any HTML element, not just iframes.
 *
 * @param element - The HTML element to apply dimensions to
 * @param dimensions - The dimensions object containing width and/or height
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
	return new Promise((resolve) => {
		// "none" also overrides a transition from the page's stylesheet.
		element.style.transition = "none";
		element.style.opacity = "0";

		// Force reflow
		void element.offsetHeight;

		element.style.transition = `opacity ${duration}ms ease-in`;
		element.style.opacity = "1";

		setTimeout(resolve, duration);
	});
}

/** Fades an element out, timed as {@link fadeIn}; the caller removes it. */
function fadeOut(element: HTMLElement, duration: number): Promise<void> {
	return new Promise((resolve) => {
		element.style.transition = `opacity ${duration}ms ease-out`;
		element.style.opacity = "0";

		setTimeout(resolve, duration);
	});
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
 * This function performs a smooth transition from the prerender loading state
 * to the actual content, which is already in the DOM. The process:
 * 1. If a prerender element exists, fade it out and remove it from the DOM
 * 2. Stop if `shouldShow` reports that the content should stay hidden
 * 3. Make the actual content visible and fade it in from an opacity of 0. Content
 *    that an explicit show already revealed keeps its opacity, because fading it
 *    in would make it blink; the swap still waits for the same duration
 *
 * Both fade animations use {@link FADE_DURATION_MS} for a quick but smooth transition.
 *
 * @param prerenderElement - The prerender placeholder element, or `null` if none exists
 * @param actualElement - The actual content element to display
 * @param shouldShow - Checks the latest explicit visibility request after loading fades
 * @returns A Promise that resolves when the swap animation completes
 *
 * @internal
 */
export async function swapPrerenderContent(
	prerenderElement: HTMLElement | null,
	actualElement: HTMLElement,
	shouldShow: () => boolean,
): Promise<void> {
	if (prerenderElement) {
		await fadeOut(prerenderElement, FADE_DURATION_MS);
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
		await waitForFade(FADE_DURATION_MS);
		return;
	}
	await fadeIn(actualElement, FADE_DURATION_MS);
}
