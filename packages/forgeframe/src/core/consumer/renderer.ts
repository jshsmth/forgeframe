import type { ContextType } from "../../constants";
import { CONTEXT } from "../../constants";
import { ForgeFrameError } from "../../errors";
import {
	type ConfiguredDisplay,
	createIframeElement,
	destroyIframe,
	ensureIframeBox,
	focusIframe,
	hideIframe,
	showIframe,
	watchIframeLoading,
	watchIframeRemoval,
} from "../../render/iframe";
import { resolveIframeSandbox } from "../../render/iframe-configuration";
import {
	closePopup,
	focusPopup,
	mustOpenPopupDirectly,
	navigatePopup,
	openPopup,
	readBlankPopupDocument,
	requireBlankPopup,
	resizePopup,
	watchPopupClose,
} from "../../render/popup";
import { assertPopupFeatures } from "../../render/popup-layout";
import {
	applyDimensions,
	defaultContainerTemplate,
	defaultPrerenderTemplate,
	swapPrerenderContent,
} from "../../render/templates";
import type { TemplateContext } from "../../types/templates";
import type { Dimensions, PopupFeatures } from "../../types/utility";
import { dimensionsInsideWrapper } from "../../utils/dimension";
import { isWindowClosed } from "../../window/helpers";
import type { NormalizedOptions } from "./types";

const DETACHED_IFRAME_CONTAINER_ERROR =
	"Iframe container must be attached to the document";

/**
 * Popups that renders in progress hold. A window carries no metadata between
 * its claim and its navigation, so a second render could otherwise take it.
 */
const claimedPopups = new WeakSet<Window>();

/**
 * What a resize did: `"resized"`, `"unmounted"` when no iframe is mounted and
 * no popup is open, or `"denied"` when the browser refused to resize the popup.
 * @internal
 */
export type ResizeOutcome = "resized" | "unmounted" | "denied";

/**
 * Parameters required to open iframe/popup host content.
 * @internal
 */
export interface ConsumerOpenParams {
	assertActive: () => void;
	/** Runs once a popup shows its loading content; may throw to stop the render. */
	onPopupLoadingShown: () => void;
	buildUrl: () => string;
	buildBodyParams: () => URLSearchParams;
	buildWindowName: () => string;
	onPopupClose: () => void;
	/** The consumer page is being left while its popup is open. */
	onPageHide: () => void;
	/** The page removed the iframe and did not put it back. */
	onIframeRemoved: () => void;
	/** The page moved an iframe whose POST navigation the browser cannot repeat. */
	onPostFrameLost: () => void;
	registerCleanup: (cleanupFn: () => void) => void;
}

/**
 * Whether the page has put an element somewhere, also in a shadow root. The
 * fragment that a cloned `<template>` leaves its elements in is no such place.
 */
function isPlaced({ parentNode }: Element): boolean {
	return (
		parentNode !== null &&
		(parentNode.nodeType !== Node.DOCUMENT_FRAGMENT_NODE ||
			"host" in parentNode)
	);
}

/**
 * Owns consumer rendering concerns (container resolution, prerender, iframe/popup lifecycle).
 * @internal
 */
export class ConsumerRenderer<P extends Record<string, unknown>> {
	public context: ContextType;

	/** Active iframe instance when rendering in iframe mode. */
	public iframe: HTMLIFrameElement | null = null;

	public container: HTMLElement | null = null;

	/** Prerender element currently displayed while host initializes. */
	public prerenderElement: HTMLElement | null = null;

	/** Wrapper element created and owned by the renderer. */
	#ownedContainer: HTMLElement | null = null;

	/** Caller mount retained while templates replace the active container. */
	#mountContainer: HTMLElement | null = null;

	/** A popup the page opened itself, held while a render may still use it. */
	#suppliedPopup: Window | null = null;

	/** Explicit visibility requests remain separate from the loading placeholder. */
	#hidden = false;

	/** Explicit controls take precedence over configured visibility after loading. */
	#visibilityRequested = false;

	/** Caller styles temporarily changed by loading concealment and animation. */
	#loadingFrameStyles: Record<
		"display" | "visibility" | "opacity" | "transition",
		{ value: string; priority: string }
	> | null = null;

	/** Caller `display`, kept for the iframe's lifetime so every show can restore it. */
	#configuredDisplay: ConfiguredDisplay | null = null;

	constructor(
		private options: NormalizedOptions<P>,
		private uid: string,
		private getProps: () => P,
		private resolveDimensions: () => Dimensions,
		private callbacks: {
			close: () => Promise<void>;
			focus: () => void;
		},
	) {
		this.context = this.options.context;
	}

	/**
	 * Takes the popup that a render was given, so that teardown closes it.
	 *
	 * @throws ForgeFrameError `VALIDATION` outside the popup context, or the
	 * reason the window cannot be used
	 */
	claimPopup(win: Window | null): void {
		if (this.context !== CONTEXT.POPUP) {
			throw new ForgeFrameError(
				"VALIDATION",
				'The window option of render() requires the "popup" context',
			);
		}
		const popup = requireBlankPopup(win);
		if (claimedPopups.has(popup)) {
			throw new ForgeFrameError(
				"VALIDATION",
				"The window passed to render() is already used by another instance",
			);
		}
		claimedPopups.add(popup);
		this.#suppliedPopup = popup;
	}

	/** Gives up a supplied popup that no render needs any more. */
	releasePopup(): void {
		if (this.#suppliedPopup) claimedPopups.delete(this.#suppliedPopup);
		this.#suppliedPopup = null;
	}

	resolveContainer(container?: string | HTMLElement): HTMLElement {
		if (!container) {
			throw new ForgeFrameError(
				"VALIDATION",
				"Container is required for rendering",
			);
		}

		const element =
			typeof container === "string"
				? document.querySelector<HTMLElement>(container)
				: container;
		if (!element) {
			throw new ForgeFrameError(
				"VALIDATION",
				`Container "${container}" not found`,
			);
		}

		// A detached iframe has no browsing context: it never loads, and a POST
		// form targeting its name would open an untracked top-level window.
		if (this.context === CONTEXT.IFRAME && !element.isConnected) {
			throw new ForgeFrameError("VALIDATION", DETACHED_IFRAME_CONTAINER_ERROR);
		}
		return element;
	}

	/**
	 * Creates and displays prerender/loading content.
	 */
	async prerender(
		buildWindowName: () => string,
		assertActive: () => void,
	): Promise<void> {
		if (!this.container) return;

		const mountContainer = this.container;
		this.#mountContainer = mountContainer;

		const props = this.getProps();
		const prerenderTemplateFn =
			this.options.prerenderTemplate ?? defaultPrerenderTemplate;
		const containerTemplateFn =
			this.options.containerTemplate ?? defaultContainerTemplate;

		const dimensions = this.resolveDimensions();
		assertActive();

		if (this.context === CONTEXT.IFRAME) {
			const windowName = buildWindowName();
			assertActive();
			this.iframe = this.createIframeElement(windowName);
			assertActive();
			this.#concealLoadingFrame(this.iframe);
			if (this.#visibilityRequested && !this.#hidden)
				showIframe(this.iframe, this.#configuredDisplay);
		}

		const prerenderContext = this.#createTemplateContext(
			props,
			this.options.prerenderTemplate
				? dimensions
				: this.#contentDimensions(dimensions),
			mountContainer,
			null,
		);
		this.prerenderElement = prerenderTemplateFn(prerenderContext);
		assertActive();
		const templateContext = this.#createTemplateContext(
			props,
			dimensions,
			mountContainer,
			this.prerenderElement,
		);

		const containerEl = containerTemplateFn(templateContext);
		assertActive();
		this.#mountPrerenderContent(mountContainer, containerEl, assertActive);

		// Computed display exists only once attached. Shown frames must be visible,
		// and lazy frames need a layout box before navigation, even while hidden.
		const shown = this.#visibilityRequested && !this.#hidden;
		if (this.iframe && (shown || this.iframe.loading === "lazy"))
			ensureIframeBox(this.iframe);
	}

	/** Saves caller styles and conceals loading frames according to navigation needs. */
	#concealLoadingFrame(frame: HTMLIFrameElement): void {
		const frameStyle = frame.style;
		const capture = (property: string) => ({
			value: frameStyle.getPropertyValue(property),
			priority: frameStyle.getPropertyPriority(property),
		});
		this.#configuredDisplay = capture("display");
		this.#loadingFrameStyles = {
			display: this.#configuredDisplay,
			visibility: capture("visibility"),
			opacity: capture("opacity"),
			transition: capture("transition"),
		};
		if (frame.loading === "lazy") {
			// Lazy navigation requires a layout box, even for a configured hidden frame.
			if (frameStyle.display === "none") frameStyle.removeProperty("display");
		} else {
			// Eager frames must not add a second layout box beside the loading template.
			frameStyle.display = "none";
		}
		frameStyle.visibility = "hidden";
	}

	/** Restores loading styles while retaining explicit visibility control precedence. */
	#restoreLoadingFrameStyles(frame: HTMLIFrameElement): void {
		if (!this.#loadingFrameStyles) return;
		for (const property of [
			"display",
			"visibility",
			"opacity",
			"transition",
		] as const) {
			if (
				this.#visibilityRequested &&
				(property === "display" || property === "visibility")
			)
				continue;
			const { value, priority } = this.#loadingFrameStyles[property];
			frame.style.setProperty(
				property,
				property === "visibility" && !value ? "visible" : value,
				priority,
			);
		}
		this.#loadingFrameStyles = null;
	}

	/** The dimensions for what goes into the container, which may have them too. */
	#contentDimensions(dimensions: Dimensions): Dimensions {
		return this.options.containerTemplate
			? dimensions
			: dimensionsInsideWrapper(dimensions);
	}

	/** Constructs template data without invoking user templates. */
	#createTemplateContext(
		props: P,
		dimensions: Dimensions,
		container: HTMLElement,
		prerenderFrame: HTMLElement | null,
	): TemplateContext<P> {
		return {
			uid: this.uid,
			tag: this.options.tag,
			context: this.context,
			dimensions,
			props,
			doc: document,
			container,
			frame: this.iframe,
			prerenderFrame,
			close: () => this.callbacks.close(),
			focus: () => this.callbacks.focus(),
			cspNonce: this.options.cspNonce,
		};
	}

	/** Mounts only renderer-owned artifacts, checking cancellation after each DOM action. */
	#mountPrerenderContent(
		mountContainer: HTMLElement,
		containerEl: HTMLElement | null | undefined,
		assertActive: () => void,
	): void {
		if (containerEl) {
			if (containerEl !== mountContainer) {
				if (!isPlaced(containerEl)) this.#ownedContainer = containerEl;
				mountContainer.appendChild(containerEl);
				assertActive();
			}
			this.container = containerEl;
		}

		if (this.prerenderElement && !isPlaced(this.prerenderElement)) {
			(this.container as HTMLElement).appendChild(this.prerenderElement);
			assertActive();
		}
		if (this.iframe && !this.iframe.parentNode) {
			(this.container as HTMLElement).appendChild(this.iframe);
			assertActive();
		}
	}

	/**
	 * Creates an iframe element without setting src (for prerender phase).
	 */
	createIframeElement(windowName: string): HTMLIFrameElement {
		const dimensions = this.#contentDimensions(this.resolveDimensions());
		const props = this.getProps();
		const attributes =
			typeof this.options.attributes === "function"
				? this.options.attributes(props)
				: (this.options.attributes ?? {});
		const style =
			typeof this.options.style === "function"
				? this.options.style(props)
				: (this.options.style ?? {});

		return createIframeElement({
			name: windowName,
			dimensions,
			attributes,
			// On the text baseline, a large inherited line height would push the
			// iframe down in the default container, which clips it.
			style: this.options.containerTemplate
				? style
				: { verticalAlign: "top", ...style },
			sandbox: resolveIframeSandbox(this.options.sandbox),
		});
	}

	/**
	 * Opens host content in iframe or popup context.
	 */
	open(params: ConsumerOpenParams): Window | null {
		const url = params.buildUrl();
		params.assertActive();
		const bodyParams = params.buildBodyParams();
		params.assertActive();
		const hasBodyParams = bodyParams.toString().length > 0;

		return this.context === CONTEXT.IFRAME
			? this.#openIframe(params, url, bodyParams, hasBodyParams)
			: this.openPopup(params, url, bodyParams, hasBodyParams);
	}

	#openIframe(
		params: ConsumerOpenParams,
		url: string,
		bodyParams: URLSearchParams,
		hasBodyParams: boolean,
	): Window | null {
		// Templates and lifecycle callbacks can detach the mount after resolution.
		if (!this.iframe?.isConnected) {
			throw new ForgeFrameError("VALIDATION", DETACHED_IFRAME_CONTAINER_ERROR);
		}
		if (hasBodyParams) {
			this.submitBodyForm(this.iframe.name, url, bodyParams);
			watchPostFrame(this.iframe, params.onPostFrameLost);
		} else {
			this.iframe.src = url;
		}
		params.registerCleanup(
			watchIframeRemoval(this.iframe, params.onIframeRemoved),
		);

		return this.iframe.contentWindow;
	}

	/**
	 * Calls back once the opened host page can be expected to load, which a lazy
	 * iframe puts off until it nears the viewport.
	 *
	 * @returns A function that stops waiting
	 */
	watchHostLoading(onLoading: () => void): () => void {
		if (this.iframe) return watchIframeLoading(this.iframe, onLoading);
		onLoading();
		return () => undefined;
	}

	private openPopup(
		params: ConsumerOpenParams,
		url: string,
		bodyParams: URLSearchParams,
		hasBodyParams: boolean,
	): Window {
		const windowName = params.buildWindowName();
		params.assertActive();
		const supplied = this.#suppliedPopup;
		// Before the dimensions, which check the props again.
		const position = supplied ? {} : this.#resolvePopupFeatures();
		params.assertActive();
		const dimensions = this.resolveDimensions();
		params.assertActive();
		const opensDirectly =
			!supplied && !hasBodyParams && mustOpenPopupDirectly();
		// Either way the popup is blank at first, so content can be drawn in it.
		// A supplied one is checked again, because the user may have closed it.
		const popup = supplied
			? requireBlankPopup(supplied)
			: openPopup({
					url: opensDirectly ? url : "about:blank",
					name: windowName,
					dimensions,
					position,
				});
		if (supplied) popup.name = windowName;

		try {
			params.assertActive();
			this.#showPopupLoading(popup, dimensions);
			params.assertActive();
			params.onPopupLoadingShown();
			if (hasBodyParams) this.submitBodyForm(windowName, url, bodyParams);
			else if (!opensDirectly) navigatePopup(popup, url);
		} catch (error) {
			closePopup(popup);
			throw error;
		}

		const stopWatching = watchPopupClose(popup, params.onPopupClose);
		params.registerCleanup(stopWatching);
		// `pagehide` also covers a page kept for the Back button: nothing could
		// receive the popup's calls while the user is on another page.
		window.addEventListener("pagehide", params.onPageHide);
		params.registerCleanup(() =>
			window.removeEventListener("pagehide", params.onPageHide),
		);

		return popup;
	}

	#resolvePopupFeatures(): PopupFeatures {
		const { popupFeatures = {} } = this.options;
		if (typeof popupFeatures !== "function") return popupFeatures;
		const features = popupFeatures(this.getProps());
		assertPopupFeatures(features);
		return features;
	}

	/** Draws the loading content that a popup shows until its host page arrives. */
	#showPopupLoading(popup: Window, dimensions: Dimensions): void {
		const doc = readBlankPopupDocument(popup);
		if (!doc?.body) return;
		// What the page drew in a popup it opened itself.
		const pageContent = [...doc.body.childNodes];
		const template = this.options.popupPrerenderTemplate;
		const context = {
			...this.#createTemplateContext(
				this.getProps(),
				dimensions,
				doc.body,
				null,
			),
			doc,
		};
		const element = template
			? template(context)
			: // The browser may give the popup another size than it was asked for.
				defaultPrerenderTemplate({
					...context,
					dimensions: { width: "100%", height: "100%" },
				});
		if (!element) return;
		for (const node of pageContent) {
			// The template may have reused some of it in its element.
			if (node.parentNode === doc.body && !node.contains(element))
				node.remove();
		}
		if (!isPlaced(element)) doc.body.appendChild(element);
	}

	/**
	 * Completes transient loading content after initialization in either context.
	 */
	async completePrerender(): Promise<void> {
		if (this.context === CONTEXT.IFRAME && this.iframe && this.container) {
			await swapPrerenderContent(
				this.prerenderElement,
				this.iframe,
				// The default reveal temporarily replaces these styles. Caller-styled
				// frames become ready by restoring their styles without that reveal.
				() =>
					!this.#hidden &&
					Object.values(this.#loadingFrameStyles ?? {}).every(
						({ value }) => !value,
					),
				this.options.fadeDuration,
			);
			this.prerenderElement = null;
			if (this.iframe && this.#loadingFrameStyles) {
				this.#restoreLoadingFrameStyles(this.iframe);
				if (this.#hidden) hideIframe(this.iframe);
			}
		} else if (this.context === CONTEXT.POPUP) {
			this.prerenderElement?.remove();
			this.prerenderElement = null;
			if (this.#ownedContainer && !this.options.containerTemplate) {
				this.#ownedContainer.remove();
				this.#ownedContainer = null;
				this.container = this.#mountContainer;
			}
		}
	}

	/**
	 * Submits a hidden form to navigate a target window via POST.
	 */
	submitBodyForm(
		target: string,
		actionUrl: string,
		params: URLSearchParams,
	): void {
		const doc = this.container?.ownerDocument ?? document;
		const root = doc.body ?? doc.documentElement;
		if (!root) {
			throw new ForgeFrameError(
				"VALIDATION",
				"Document root is unavailable for bodyParam form submission",
			);
		}

		const form = doc.createElement("form");
		form.method = "POST";
		form.action = actionUrl;
		form.target = target;
		form.style.display = "none";
		const formPrototype = Object.getPrototypeOf(form) as HTMLFormElement;

		try {
			for (const [key, value] of params.entries()) {
				const input = doc.createElement("input");
				input.type = "hidden";
				input.name = key;
				input.value = value;
				formPrototype.appendChild.call(form, input);
			}

			root.appendChild(form);
			// Named form controls can shadow methods on the form instance.
			formPrototype.submit.call(form);
		} finally {
			formPrototype.remove.call(form);
		}
	}

	/** The user can close a popup before the consumer notices. */
	#isOpenPopup(hostWindow: Window | null): hostWindow is Window {
		return this.context === CONTEXT.POPUP && !isWindowClosed(hostWindow);
	}

	/**
	 * Focuses iframe/popup context.
	 *
	 * @returns `false` when no iframe is mounted and no popup is open.
	 */
	focus(hostWindow: Window | null): boolean {
		if (this.context === CONTEXT.IFRAME && this.iframe) {
			focusIframe(this.iframe);
			return true;
		}
		if (this.#isOpenPopup(hostWindow)) {
			focusPopup(hostWindow);
			return true;
		}
		return false;
	}

	/**
	 * Turns the size of the host's content into that of the iframe, which also
	 * has its own border and padding. Followed widths stay within the container.
	 */
	fitContent(content: Dimensions): Dimensions {
		const { iframe } = this;
		if (!iframe) return content;
		const styles = getComputedStyle(iframe);
		const readEdges = (start: string, end: string): number =>
			[
				`border-${start}-width`,
				`border-${end}-width`,
				`padding-${start}`,
				`padding-${end}`,
			].reduce(
				(sum, name) =>
					sum + (Number.parseFloat(styles.getPropertyValue(name)) || 0),
				0,
			);
		const fitted: Dimensions = {};
		if (typeof content.width === "number") {
			fitted.width = content.width + readEdges("left", "right");
			const wrapper = this.options.containerTemplate
				? null
				: this.#ownedContainer;
			for (const box of [iframe, wrapper])
				if (box && getComputedStyle(box).maxWidth === "none")
					box.style.maxWidth = "100%";
		}
		if (typeof content.height === "number")
			fitted.height = content.height + readEdges("top", "bottom");
		// The wrapper is as large as the whole iframe, so both sizes mean the same.
		iframe.style.boxSizing = "border-box";
		return fitted;
	}

	resize(dimensions: Dimensions, hostWindow: Window | null): ResizeOutcome {
		if (this.context === CONTEXT.IFRAME && this.iframe) {
			const contentDimensions = this.#contentDimensions(dimensions);
			// The page may have moved the iframe out of the wrapper.
			const wrapped = this.iframe.parentNode === this.#ownedContainer;
			applyDimensions(this.iframe, wrapped ? contentDimensions : dimensions);
			if (this.#ownedContainer && !this.options.containerTemplate) {
				applyDimensions(this.#ownedContainer, dimensions);
			}
			if (this.prerenderElement && !this.options.prerenderTemplate) {
				applyDimensions(this.prerenderElement, contentDimensions);
			}
			return "resized";
		}
		if (this.#isOpenPopup(hostWindow)) {
			return resizePopup(hostWindow, dimensions) ? "resized" : "denied";
		}
		return "unmounted";
	}

	show(): void {
		// Recorded in any context: a popup default can still render as an iframe.
		this.#hidden = false;
		this.#visibilityRequested = true;
		if (this.iframe) showIframe(this.iframe, this.#configuredDisplay);
	}

	hide(): void {
		this.#hidden = true;
		this.#visibilityRequested = true;
		if (this.iframe) {
			if (this.#loadingFrameStyles && this.iframe.loading === "lazy")
				this.iframe.style.visibility = "hidden";
			else hideIframe(this.iframe);
		}
	}

	/**
	 * Destroys rendered iframe/popup DOM artifacts.
	 */
	destroy(hostWindow: Window | null): void {
		if (this.iframe) {
			destroyIframe(this.iframe);
			this.iframe = null;
		}

		if (this.context === CONTEXT.POPUP && hostWindow) {
			closePopup(hostWindow);
		}
		// Also covers a render that ends before it reaches the supplied popup.
		if (this.#suppliedPopup) closePopup(this.#suppliedPopup);
		this.releasePopup();

		this.prerenderElement?.remove();
		this.prerenderElement = null;
		this.#ownedContainer?.remove();
		this.#ownedContainer = null;

		this.container = null;
		this.#mountContainer = null;
		this.#loadingFrameStyles = null;
		this.#configuredDisplay = null;
	}
}

/**
 * Reports once when an iframe loads in another window than it was opened in.
 *
 * @remarks
 * Moving an iframe to another parent gives it a new window that loads its
 * `src`. A POST navigation leaves no `src`, so that window stays blank.
 * @internal
 */
function watchPostFrame(frame: HTMLIFrameElement, onLost: () => void): void {
	const openedWindow = frame.contentWindow;
	const onLoad = () => {
		if (frame.contentWindow === openedWindow) return;
		frame.removeEventListener("load", onLoad);
		onLost();
	};
	frame.addEventListener("load", onLoad);
}
