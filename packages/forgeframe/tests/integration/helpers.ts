/**
 * Shared cross-window helpers for ForgeFrame integration tests.
 *
 * Exercises consumer and host runtimes through real `postMessage` dispatch,
 * `window.name` bootstrap payloads, and public `initHost()` running in a
 * separate jsdom window with an explicit consumer allowlist.
 */
import { JSDOM } from "jsdom";
import { onTestFinished, vi } from "vitest";
import {
	createRequestMessage,
	serializeMessage,
} from "@/communication/protocol";
import { clearComponents, closeAll } from "@/core/component";
import { getHost } from "@/core/host/bootstrap";
import { initHost } from "@/index";
import * as popupModule from "@/render/popup";
import type {
	AnyComponent,
	ComponentInstance,
	Host,
	InferablePropsDefinition,
	InferProps,
	OriginMatcher,
	PropsDefinition,
	PropsOf,
	RemoteValue,
} from "@/types";
import { requireValue } from "../require-value";

const DEFAULT_HOST_URL = "https://host.example.com/widget";
const GLOBAL_BINDINGS = ["window", "document", "self"] as const;

type GlobalBinding = (typeof GLOBAL_BINDINGS)[number];
type GlobalBindingSnapshot = Map<GlobalBinding, PropertyDescriptor | undefined>;

function captureGlobalBindings(): GlobalBindingSnapshot {
	const snapshot: GlobalBindingSnapshot = new Map();

	for (const binding of GLOBAL_BINDINGS) {
		snapshot.set(binding, Object.getOwnPropertyDescriptor(globalThis, binding));
	}

	return snapshot;
}

function setGlobalBinding(binding: GlobalBinding, value: unknown): void {
	Object.defineProperty(globalThis, binding, {
		configurable: true,
		writable: true,
		value,
	});
}

function restoreGlobalBindings(snapshot: GlobalBindingSnapshot): void {
	for (const binding of GLOBAL_BINDINGS) {
		const descriptor = snapshot.get(binding);
		if (descriptor) {
			Object.defineProperty(globalThis, binding, descriptor);
			continue;
		}

		Reflect.deleteProperty(globalThis, binding);
	}
}

/**
 * What a harness host starts from: a component for `initHost(Component, ...)`,
 * or prop definitions (or nothing) for the tag-agnostic form.
 */
export type HarnessHostDefinition = InferablePropsDefinition | AnyComponent;

/** The props of a harness host started from `D`, as `initHost()` infers them. */
export type HarnessHostProps<D> = [D] extends [never]
	? Record<string, unknown>
	: D extends AnyComponent
		? PropsOf<D>
		: D extends InferablePropsDefinition
			? InferProps<D>
			: never;

/** Overrides for the options the harness passes to `initHost()`. */
export interface HarnessHostOptions {
	/** Defaults to the harness consumer origin. */
	consumerOrigins?: OriginMatcher;
	autoInit?: boolean;
}

type BootstrapHost = <const D extends HarnessHostDefinition = never>(
	definition?: D,
	options?: HarnessHostOptions,
) => Host<HarnessHostProps<D>> | null;

type BootstrappedHost<P extends Record<string, unknown>> = {
	host: Host<P>;
	hostProps: RemoteValue<P>;
};

function waitForNextTick(): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, 0);
	});
}

interface FormSubmissionRecord {
	action: string;
	target: string;
	method: string;
	fields: Record<string, string>;
}

interface PopupOpenRecord {
	url: string;
	name: string;
	features: string;
}

export function dispatchForgeFrameRequest(options: {
	targetWindow: Window & typeof globalThis;
	sourceWindow: Window;
	origin: string;
	name: string;
	data?: unknown;
	claimedUid?: string;
	claimedDomain?: string;
}): void {
	const request = createRequestMessage(
		`integration-${options.name}-${Math.random().toString(36).slice(2)}`,
		options.name,
		options.data ?? {},
		{
			uid: options.claimedUid ?? "integration-source",
			domain: options.claimedDomain ?? options.origin,
		},
	);

	options.targetWindow.dispatchEvent(
		new options.targetWindow.MessageEvent("message", {
			data: serializeMessage(request),
			origin: options.origin,
			source: options.sourceWindow,
		}),
	);
}

interface BaseIntegrationHarness {
	consumerWindow: Window & typeof globalThis;
	consumerOrigin: string;
	hostWindow: Window & typeof globalThis;
	hostOrigin: string;
	withHostGlobals: <T>(callback: () => T) => T;
	withHostGlobalsAsync: <T>(callback: () => Promise<T>) => Promise<T>;
	bootstrapHost: BootstrapHost;
	getLastFormSubmission: () => FormSubmissionRecord | null;
	flushMessages: () => Promise<void>;
	cleanup: () => Promise<void>;
}

export interface IframeIntegrationHarness extends BaseIntegrationHarness {
	waitForIframe: (container?: ParentNode) => Promise<HTMLIFrameElement>;
	attachHostToIframe: (iframe: HTMLIFrameElement) => void;
	bootstrapIframeHost: <const D extends HarnessHostDefinition = never>(
		container: ParentNode,
		definition?: D,
		options?: HarnessHostOptions,
	) => Promise<
		BootstrappedHost<HarnessHostProps<D>> & { iframe: HTMLIFrameElement }
	>;
	/**
	 * Renders `instance` into a new container, starts its host from `definition`,
	 * and resolves once both sides are ready.
	 */
	renderHost: <const D extends HarnessHostDefinition = never>(
		instance: { render: ComponentInstance<never>["render"] },
		definition?: D,
		options?: HarnessHostOptions,
	) => Promise<
		BootstrappedHost<HarnessHostProps<D>> & {
			iframe: HTMLIFrameElement;
			container: HTMLElement;
		}
	>;
}

export interface PopupIntegrationHarness extends BaseIntegrationHarness {
	waitForPopupOpen: () => Promise<PopupOpenRecord>;
	getLastPopupOpen: () => PopupOpenRecord | null;
	/** The URL the last popup loaded after it opened blank, except by POST. */
	getLastPopupNavigation: () => string | null;
	blockNextPopup: () => void;
	/** Opens the popup as a page does before it calls `render()`: blank and unnamed. */
	openBlankPopup: () => Window & typeof globalThis;
	/** Starts the host in the popup opened with `openBlankPopup()`. */
	bootstrapSuppliedPopupHost: PopupIntegrationHarness["bootstrapPopupHost"];
	bootstrapPopupHost: <const D extends HarnessHostDefinition = never>(
		definition?: D,
		options?: HarnessHostOptions,
	) => Promise<BootstrappedHost<HarnessHostProps<D>>>;
}

function createBaseIntegrationHarness(options?: {
	hostUrl?: string;
	popup?: boolean;
}): BaseIntegrationHarness & {
	attachHostToIframe: (iframe: HTMLIFrameElement) => void;
	waitForIframe: (container?: ParentNode) => Promise<HTMLIFrameElement>;
	waitForPopupOpen: () => Promise<PopupOpenRecord>;
	getLastPopupOpen: () => PopupOpenRecord | null;
	/** The URL the last popup loaded after it opened blank, except by POST. */
	getLastPopupNavigation: () => string | null;
	blockNextPopup: () => void;
	openBlankPopup: PopupIntegrationHarness["openBlankPopup"];
	bootstrapSuppliedPopupHost: PopupIntegrationHarness["bootstrapPopupHost"];
	bootstrapIframeHost: IframeIntegrationHarness["bootstrapIframeHost"];
	renderHost: IframeIntegrationHarness["renderHost"];
	bootstrapPopupHost: PopupIntegrationHarness["bootstrapPopupHost"];
} {
	const consumerWindow = window;
	const consumerOrigin = consumerWindow.location.origin;

	const hostDom = new JSDOM("<!doctype html><html><body></body></html>", {
		url: options?.hostUrl ?? DEFAULT_HOST_URL,
		pretendToBeVisual: true,
	});
	// @types/jsdom types `window` as its own DOMWindow; the document's
	// defaultView is the same window, typed as lib.dom's.
	const hostWindow = requireValue(hostDom.window.document.defaultView);
	const hostOrigin = hostWindow.location.origin;

	const originalConsumerPostMessage =
		consumerWindow.postMessage.bind(consumerWindow);
	const originalHostPostMessage = hostWindow.postMessage.bind(hostWindow);
	const originalWindowOpen = consumerWindow.open.bind(consumerWindow);
	const originalFormSubmit = consumerWindow.HTMLFormElement.prototype.submit;

	let cleanedUp = false;
	let popupBlocked = false;
	let lastFormSubmission: FormSubmissionRecord | null = null;
	let lastPopupOpen: PopupOpenRecord | null = null;
	let lastPopupNavigation: string | null = null;

	Object.defineProperty(hostWindow, "parent", {
		configurable: true,
		value: options?.popup ? hostWindow : consumerWindow,
	});
	Object.defineProperty(hostWindow, "opener", {
		configurable: true,
		value: options?.popup ? consumerWindow : null,
	});
	Object.defineProperty(hostWindow.document, "referrer", {
		configurable: true,
		value: `${consumerOrigin}/forgeframe-integration`,
	});
	Object.defineProperty(hostWindow, "focus", {
		configurable: true,
		writable: true,
		value: () => undefined,
	});

	/** Delivers messages posted to `target` as the browser does: to its exact origin. */
	const receiveMessagesFrom = (
		target: Window & typeof globalThis,
		sender: Window & typeof globalThis,
	): void => {
		const { origin } = sender.location;
		target.postMessage = ((data: unknown, targetOrigin: string) => {
			if (targetOrigin !== target.location.origin) return;
			queueMicrotask(() => {
				target.dispatchEvent(
					new target.MessageEvent("message", { data, origin, source: sender }),
				);
			});
		}) as Window["postMessage"];
	};
	receiveMessagesFrom(consumerWindow, hostWindow);
	receiveMessagesFrom(hostWindow, consumerWindow);

	if (options?.popup) {
		consumerWindow.open = ((
			url: string,
			name: string,
			features: string,
		): Window | null => {
			if (popupBlocked) {
				popupBlocked = false;
				return null;
			}

			lastPopupOpen = { url, name, features };
			hostWindow.name = name;
			return hostWindow;
		}) as Window["open"];
		// jsdom reports WebKit's vendor, for which popups open without navigating.
		vi.spyOn(consumerWindow.navigator, "vendor", "get").mockReturnValue("");
		// jsdom does not implement navigation.
		vi.spyOn(popupModule, "navigatePopup").mockImplementation((_popup, url) => {
			lastPopupNavigation = url;
			hostDom.reconfigure({ url });
		});
	}

	consumerWindow.HTMLFormElement.prototype.submit = function submit(
		this: HTMLFormElement,
	): void {
		lastFormSubmission = {
			action: this.action,
			target: this.target,
			method: (this.method || "get").toUpperCase(),
			fields: Object.fromEntries(new consumerWindow.FormData(this)) as Record<
				string,
				string
			>,
		};
		hostDom.reconfigure({ url: this.action });
	};

	const withHostGlobals = <T>(callback: () => T): T => {
		const snapshot = captureGlobalBindings();

		setGlobalBinding("window", hostWindow);
		setGlobalBinding("document", hostWindow.document);
		setGlobalBinding("self", hostWindow);

		try {
			return callback();
		} finally {
			restoreGlobalBindings(snapshot);
		}
	};

	const withHostGlobalsAsync = async <T>(
		callback: () => Promise<T>,
	): Promise<T> => {
		const snapshot = captureGlobalBindings();

		setGlobalBinding("window", hostWindow);
		setGlobalBinding("document", hostWindow.document);
		setGlobalBinding("self", hostWindow);

		try {
			return await callback();
		} finally {
			restoreGlobalBindings(snapshot);
		}
	};

	// vi.waitFor polls on real timers, so it also works while a test fakes
	// them; under fake timers each poll also advances the fake clock by 50ms.
	const waitForIframe = (
		container: ParentNode = document,
	): Promise<HTMLIFrameElement> =>
		vi.waitFor(
			() => {
				const iframe = container.querySelector("iframe");
				if (!(iframe instanceof consumerWindow.HTMLIFrameElement))
					throw new Error(
						"Timed out waiting for the ForgeFrame iframe to be created",
					);
				return iframe;
			},
			{ timeout: 1000 },
		);

	const attachHostToIframe = (iframe: HTMLIFrameElement): void => {
		Object.defineProperty(iframe, "contentWindow", {
			configurable: true,
			value: hostWindow,
		});
		Object.defineProperty(iframe, "contentDocument", {
			configurable: true,
			value: hostWindow.document,
		});
		Object.defineProperty(hostWindow, "frameElement", {
			configurable: true,
			value: iframe,
		});

		hostWindow.name = iframe.name;
		if (iframe.src && iframe.src !== "about:blank") {
			try {
				hostDom.reconfigure({ url: options?.hostUrl ?? iframe.src });
			} catch {
				// Ignore invalid iframe navigation targets in tests.
			}
		}
	};

	const waitForPopupOpen = (): Promise<PopupOpenRecord> =>
		vi.waitFor(() => requireValue(lastPopupOpen), { timeout: 1000 });

	const bootstrapHost: BootstrapHost = <D extends HarnessHostDefinition>(
		definition?: D,
		options: HarnessHostOptions = {},
	) => {
		const hostOptions = {
			consumerOrigins: options.consumerOrigins ?? consumerOrigin,
			...(options.autoInit === undefined ? {} : { autoInit: options.autoInit }),
		};
		// initHost() infers the same props type from the definition.
		return withHostGlobals(() =>
			typeof definition === "function"
				? initHost(definition, hostOptions)
				: initHost({
						...hostOptions,
						props:
							(definition as PropsDefinition<Record<string, unknown>>) ??
							"unchecked",
					}),
		) as Host<HarnessHostProps<D>> | null;
	};

	/** Starts a host and waits for `ready`, which resolves to its props. */
	const startReadyHost = async <const D extends HarnessHostDefinition = never>(
		definition?: D,
		options?: HarnessHostOptions,
	): Promise<BootstrappedHost<HarnessHostProps<D>>> => {
		const host = bootstrapHost<D>(definition, options);
		if (!host) {
			throw new Error("Expected initHost() to create a host instance");
		}

		return { host, hostProps: await host.ready };
	};

	const bootstrapIframeHost: IframeIntegrationHarness["bootstrapIframeHost"] =
		async (container, definition, options) => {
			const iframe = await waitForIframe(container);
			attachHostToIframe(iframe);
			return { ...(await startReadyHost(definition, options)), iframe };
		};

	const renderHost: IframeIntegrationHarness["renderHost"] = async (
		instance,
		definition,
		options,
	) => {
		const container = document.createElement("div");
		document.body.append(container);
		const rendered = instance.render(container);
		const started = await bootstrapIframeHost(container, definition, options);
		await rendered;
		return { ...started, container };
	};

	const bootstrapPopupHost: PopupIntegrationHarness["bootstrapPopupHost"] =
		async (definition, options) => {
			await waitForPopupOpen();
			return startReadyHost(definition, options);
		};

	const getLastFormSubmission = (): FormSubmissionRecord | null =>
		lastFormSubmission;

	const getLastPopupOpen = (): PopupOpenRecord | null => lastPopupOpen;

	const getLastPopupNavigation = (): string | null => lastPopupNavigation;

	const blockNextPopup = (): void => {
		popupBlocked = true;
	};

	const openBlankPopup = (): Window & typeof globalThis => {
		hostDom.reconfigure({ url: "about:blank" });
		hostWindow.name = "";
		return hostWindow;
	};

	const bootstrapSuppliedPopupHost: PopupIntegrationHarness["bootstrapPopupHost"] =
		async (definition, options) => {
			await vi.waitFor(() => requireValue(lastPopupNavigation), {
				timeout: 1000,
			});
			return startReadyHost(definition, options);
		};

	const flushMessages = async (): Promise<void> => {
		await Promise.resolve();
		await Promise.resolve();
		await waitForNextTick();
		await Promise.resolve();
	};

	const cleanup = async (): Promise<void> => {
		if (cleanedUp) {
			return;
		}
		cleanedUp = true;

		try {
			await closeAll();
		} finally {
			clearComponents();
			withHostGlobals(() => {
				getHost()?.destroy();
			});

			consumerWindow.postMessage = originalConsumerPostMessage;
			hostWindow.postMessage = originalHostPostMessage;
			consumerWindow.open = originalWindowOpen;
			consumerWindow.HTMLFormElement.prototype.submit = originalFormSubmit;
			consumerWindow.document.body.innerHTML = "";
			hostWindow.close();
		}
	};

	onTestFinished(cleanup);

	return {
		consumerWindow,
		consumerOrigin,
		hostWindow,
		hostOrigin,
		withHostGlobals,
		withHostGlobalsAsync,
		getLastFormSubmission,
		flushMessages,
		waitForIframe,
		attachHostToIframe,
		waitForPopupOpen,
		getLastPopupOpen,
		getLastPopupNavigation,
		blockNextPopup,
		openBlankPopup,
		bootstrapSuppliedPopupHost,
		bootstrapHost,
		bootstrapIframeHost,
		renderHost,
		bootstrapPopupHost,
		cleanup,
	};
}

/** The harness cleans up after itself when the test that created it finishes. */
export function createIframeIntegrationHarness(options?: {
	hostUrl?: string;
}): IframeIntegrationHarness {
	return createBaseIntegrationHarness(options);
}

export function createPopupIntegrationHarness(options?: {
	hostUrl?: string;
}): PopupIntegrationHarness {
	return createBaseIntegrationHarness({
		...options,
		popup: true,
	});
}

/** The window of a same-site frame. The test's own `window` is Node's global object. */
export function frameWindow(): Window {
	const frame = document.createElement("iframe");
	document.body.append(frame);
	return frame.contentWindow as Window;
}
