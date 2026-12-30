import type { ContextType } from "../constants";
import { CONTEXT, EVENT } from "../constants";
import { ForgeFrameError, hasErrorCode } from "../errors";
import { createEventSubscriber, EventEmitter } from "../events/emitter";
import { EMPTY_PROP_DEFINITIONS } from "../props/definitions";
import { validateExports } from "../props/exports";
import {
	createDeliveryTarget,
	getPropsForHost,
	propsToRequestParams,
	validatePropsForHostTransport,
} from "../props/normalize";
import { FADE_DURATION_MS } from "../render/fade-duration";
import type { ComponentEvents, EventSubscriber } from "../types/events";
import type { PropsDefinition } from "../types/props";
import type {
	ComponentInstance,
	ComponentOptions,
	PeersOption,
	RemoteValue,
	RenderOptions,
} from "../types/runtime";
import type { Dimensions } from "../types/utility";
import { CleanupManager } from "../utils/cleanup";
import { assertDimensions } from "../utils/dimension";
import { normalizeError } from "../utils/error";
import { assertKnownOptions } from "../utils/known-options";
import { createDeferred, type Deferred } from "../utils/promise";
import { generateUID } from "../utils/uid";
import { appendComponentQuery, resolveComponentHostUrl } from "../utils/url";
import { watchPageCache } from "../window/page-cache";
import {
	CONSUMER_EVENT_NAMES,
	describeUnknownConsumerEvent,
} from "./consumer/events";
import { getPeerInstances } from "./consumer/peers";
import { selectUpdateDeliveryOrigin } from "./consumer/prop-update";
import {
	ConsumerPropsPipeline,
	type ConsumerPropsUpdateHooks,
} from "./consumer/props-pipeline";
import { ConsumerRenderer, type ResizeOutcome } from "./consumer/renderer";
import { ConsumerTransport } from "./consumer/transport";
import type { NormalizedOptions } from "./consumer/types";
import { resolveRenderContext } from "./render-context";

/**
 * Consumer-side component implementation.
 *
 * @remarks
 * This class coordinates focused subsystems for rendering, transport, and
 * prop synchronization while preserving the existing public API.
 *
 * @typeParam P - The props type passed to the component
 * @typeParam Input - The factory input, inferred from the prop schemas
 * @typeParam Exports - The exports type that the host can expose to the consumer
 *
 * @internal
 */
export class ConsumerComponent<
	P extends Record<string, unknown>,
	Input = P,
	Exports = unknown,
> implements ComponentInstance<P, Input, Exports>
{
	/** Subscribe-only view of this instance's lifecycle events. */
	public readonly event: EventSubscriber<ComponentEvents<P, Exports>>;

	/**
	 * Emitter behind {@link ConsumerComponent.event}. A private field, so plain
	 * JavaScript cannot reach `emit` either.
	 */
	readonly #emitter: EventEmitter<ComponentEvents<P, Exports>>;

	/** Data exported by the host component. */
	public exports?: RemoteValue<Exports> | undefined;

	private _uid: string;

	/**
	 * Unique instance identifier.
	 * @readonly
	 */
	public get uid(): string {
		return this._uid;
	}

	private options: NormalizedOptions<P>;

	private cleanup: CleanupManager;

	private transport!: ConsumerTransport<P, Exports>;

	private renderer!: ConsumerRenderer<P>;

	private propsPipeline!: ConsumerPropsPipeline<P>;

	private rendered = false;

	private activeRenderTask: Deferred<void> | null = null;

	private destroyed = false;

	/** The arguments of the render attempt in progress; a second call must match. */
	private renderArguments: {
		container: string | HTMLElement;
		context: ContextType | undefined;
		window: Window | null | undefined;
	} | null = null;

	/** Why the last render attempt failed; the `cause` of updates its teardown rejects. */
	private renderFailure: unknown;

	/** Whether the host or the user closed the other window, not this page. @internal */
	private closedFromOutside = false;

	/** Completion shared by direct and reentrant close requests. @internal */
	private closePromise: Promise<void> | null = null;

	/** Completion shared by close and teardown initiated by failed rendering. @internal */
	private destroyPromise: Promise<void> | null = null;

	/**
	 * Creates a new ConsumerComponent instance.
	 *
	 * @param options - Component configuration options
	 * @param props - Initial props to pass to the component
	 * @param untrackInstance - Owning factory cleanup independent of public observers
	 */
	constructor(
		options: ComponentOptions<P>,
		props?: Input,
		private untrackInstance?: (
			instance: ConsumerComponent<P, Input, Exports>,
		) => void,
	) {
		this._uid = generateUID();
		this.options = this.normalizeOptions(options);

		this.#emitter = new EventEmitter();
		this.event = createEventSubscriber(
			this.#emitter,
			CONSUMER_EVENT_NAMES,
			describeUnknownConsumerEvent,
		);
		this.cleanup = new CleanupManager();

		this.renderer = new ConsumerRenderer(
			this.options,
			this.uid,
			() => this.propsPipeline.props,
			() => this.resolveDimensions(),
			{
				close: () => this.close(),
				focus: () => this.focus(),
			},
		);

		// Schemas run user code here, but none of it receives this instance, so
		// construction needs no queue for early control calls.
		this.propsPipeline = new ConsumerPropsPipeline(this.options, { ...props });

		this.transport = new ConsumerTransport(this.uid, this.options, (url) =>
			this.resolveUrlOrigin(url),
		);

		this.setupMessageHandlers();
		this.cleanup.register(() => this.transport.destroy());
	}

	/** {@inheritDoc ComponentInstance.render} */
	async render(
		container: string | HTMLElement,
		context?: ContextType,
		options?: RenderOptions,
	): Promise<void> {
		this.assertRenderAllowed();
		if (options) assertKnownOptions("render()", options, ["window"]);
		const popup = options?.window;

		if (this.activeRenderTask) {
			this.assertSameRenderArguments(container, context, popup);
			return this.activeRenderTask.promise;
		}

		this.renderArguments = { container, context, window: popup };
		const renderTask = createDeferred<void>();
		this.activeRenderTask = renderTask;
		// Updates requested from here on wait behind this attempt.
		const propsHold = this.propsPipeline.holdForRender();
		void this.performRender(
			container,
			context,
			popup,
			propsHold.earlierWork,
			renderTask,
		).then(renderTask.resolve, renderTask.reject);
		try {
			await renderTask.promise;
		} finally {
			// Held updates are released first, so bookkeeping can never strand them.
			propsHold.release();
			this.activeRenderTask = null;
			// Teardown has closed the popup of a render that ended the instance.
			this.renderer.releasePopup();
		}
	}

	/** A render in progress can be joined only with the arguments it started with. */
	private assertSameRenderArguments(
		container: string | HTMLElement,
		context: ContextType | undefined,
		popup: Window | null | undefined,
	): void {
		if (
			this.renderArguments?.container !== container ||
			this.renderArguments.context !== context ||
			this.renderArguments.window !== popup
		) {
			throw new ForgeFrameError(
				"VALIDATION",
				"render() is already in progress with a different container, context or window; await it, or close the instance first",
			);
		}
	}

	private assertRenderAllowed(): void {
		// While a cancelled render settles, a second call still joins it.
		const closing = this.closePromise !== null && !this.activeRenderTask;
		if (this.destroyed || closing) {
			throw new ForgeFrameError("CLOSED", "Component has been destroyed");
		}

		if (this.rendered) {
			throw new ForgeFrameError(
				"VALIDATION",
				"Component has already been rendered",
			);
		}
	}

	/**
	 * Runs one render attempt. The task resolves before `rendered` is emitted,
	 * so a listener that closes the instance cannot turn a completed render
	 * into a rejection.
	 * @internal
	 */
	private async performRender(
		container: string | HTMLElement,
		context: ContextType | undefined,
		popup: Window | null | undefined,
		earlierPropsWork: Promise<void> | null,
		renderTask: Deferred<void>,
	): Promise<void> {
		this.renderer.context = resolveRenderContext(
			context,
			this.options.context,
			"Render context",
		);
		// Claimed before any other step can fail, so a refused render never emits
		// `render` or closes a popup that another instance holds.
		if (popup !== undefined) this.renderer.claimPopup(popup);
		if (earlierPropsWork) {
			await earlierPropsWork;
			this.assertRenderActive();
		}

		this.validateForRender();

		const rawUrl = this.resolveUrl();
		this.assertRenderActive();

		// URL, configuration and container failures happen before anything opens,
		// so they reject without closing the instance and a later render can retry.
		const baseUrl = resolveComponentHostUrl(
			rawUrl,
			document.baseURI,
			this.options.hostOrigins,
		).href;
		this.transport.syncTrustedOriginForUrl(baseUrl);

		validatePropsForHostTransport(
			this.propsPipeline.props,
			this.options.props,
			// A host on the consumer's origin may become a same-origin recipient,
			// so arrays of the props it may receive are checked now.
			createDeliveryTarget(new URL(baseUrl).origin, window.location.origin),
		);
		this.renderer.container = this.renderer.resolveContainer(container);

		try {
			this.#emitter.emit(EVENT.RENDER, undefined);
			this.assertRenderActive();
			// A popup closes when its page is left; see `onPageHide` in open().
			if (this.renderer.context === CONTEXT.IFRAME)
				this.cleanup.register(
					watchPageCache(
						window,
						() => this.#emitter.emit(EVENT.CACHED, undefined),
						(cachedMs) => this.#emitter.emit(EVENT.RESTORED, { cachedMs }),
					),
				);

			await this.prerender();
			this.assertRenderActive();
			await this.open(baseUrl);
			this.assertRenderActive();
			await this.waitForHost();
			this.assertRenderActive();
			await this.renderer.completePrerender();
			this.assertRenderActive();

			this.rendered = true;
			renderTask.resolve();
			this.#emitter.emit(EVENT.RENDERED, undefined);
		} catch (err) {
			const renderWasCancelled = this.isRenderCancelled();
			if (!renderWasCancelled && hasErrorCode(err, "POPUP_BLOCKED")) {
				// Nothing opened, so the instance stays usable: the caller can
				// render again, for example in an iframe.
				this.teardownRenderResources();
				throw err;
			}
			// close() already recorded the cancellation it rejected render() with.
			const failure = renderWasCancelled ? this.renderFailure : err;
			// Updates rejected by this teardown name the render failure as cause.
			this.renderFailure = failure;
			await this.destroy().catch(() => undefined);
			if (renderWasCancelled) this.teardownRenderResources();
			throw failure;
		}
	}

	private validateForRender(): void {
		this.propsPipeline.revalidateSchemaValues();
		this.assertRenderActive();
		this.propsPipeline.validateComponent(this.propsPipeline.props);
		this.assertRenderActive();
	}

	/**
	 * Closes and destroys the component.
	 *
	 * @remarks
	 * Emits the 'close' event before destruction. Safe to call multiple times.
	 */
	async close(): Promise<void> {
		if (this.closePromise) return this.closePromise;
		if (this.destroyed) return this.destroyPromise ?? undefined;

		const closeTask = createDeferred<void>();
		this.closePromise = closeTask.promise;

		this.cancelActiveRender();
		void this.performClose().then(closeTask.resolve, closeTask.reject);
		return closeTask.promise;
	}

	/**
	 * Rejects a render still in progress with its cancellation error, recorded
	 * first as `renderFailure`, so the updates it held name the same error as
	 * `cause`. A render that already completed is left alone.
	 */
	private cancelActiveRender(): void {
		if (!this.activeRenderTask || this.rendered) return;
		const cancellation = this.createRenderCancellationError();
		this.renderFailure = cancellation;
		this.activeRenderTask.reject(cancellation);
	}

	/**
	 * Closes for the host's `close()` or a popup the user closed, so an
	 * in-flight render rejects with `CLOSED` rather than `CANCELLED`.
	 * @internal
	 */
	private async closeFromOutside(afterQueued = false): Promise<void> {
		if (!this.closePromise && !this.destroyed) this.closedFromOutside = true;
		if (afterQueued) await new Promise((resolve) => setTimeout(resolve));
		return this.close();
	}

	/** Completes the one admitted close operation before its shared promise settles. */
	private async performClose(): Promise<void> {
		this.#emitter.emit(EVENT.CLOSE, undefined);
		await this.destroy();
	}

	/**
	 * Focuses the component window.
	 *
	 * @remarks
	 * For iframes, focuses the iframe element. For popups, brings the window to
	 * front. Emits `focus` only when an iframe is mounted or a popup is open.
	 * It changes only this page, so it finishes before it returns.
	 */
	focus(): void {
		if (this.renderer.focus(this.transport.hostWindow)) {
			this.#emitter.emit(EVENT.FOCUS, undefined);
		}
	}

	/**
	 * Resizes the component to the specified dimensions.
	 *
	 * @remarks
	 * Browsers do not let the consumer resize a cross-origin popup. That call
	 * throws without emitting `resize`; the host can resize its own popup with
	 * `host.resize()`.
	 *
	 * With no iframe mounted and no popup open there is nothing to resize, so
	 * the call does nothing and emits no `resize`, as `focus()` does. The
	 * resize and its event happen before the call returns.
	 *
	 * @param dimensions - New width and height for the component
	 * @throws ForgeFrameError `VALIDATION` for a size that cannot be applied, or
	 * if the browser denies resizing the popup window
	 */
	resize(dimensions: Dimensions): void {
		assertDimensions("instance.resize()", dimensions);
		const outcome = this.renderer.resize(dimensions, this.transport.hostWindow);
		if (outcome === "denied") {
			throw new ForgeFrameError(
				"VALIDATION",
				`Cannot resize the popup for component "${this.options.tag}": the browser blocks resizing a cross-origin window. Call host.resize() from the host instead.`,
			);
		}
		if (outcome === "resized") this.#emitter.emit(EVENT.RESIZE, dimensions);
	}

	/**
	 * Applies a host resize request. A popup host has already resized its own
	 * window, so only an iframe is resized here.
	 * @internal
	 */
	private resizeForHost(dimensions: Dimensions): void {
		// Without a host window the renderer resizes only an iframe.
		const outcome = this.renderer.resize(dimensions, null);
		if (
			hostResizeApplied(
				outcome,
				this.renderer.context,
				this.transport.isHostConnected(),
			)
		)
			this.#emitter.emit(EVENT.RESIZE, dimensions);
	}

	/**
	 * Shows the component if hidden.
	 *
	 * @remarks
	 * Only applicable to iframe context. Before the frame exists, the request
	 * applies once it is created.
	 */
	show(): void {
		this.renderer.show();
	}

	/**
	 * Hides the component.
	 *
	 * @remarks
	 * Only applicable to iframe context. Before the frame exists, the request
	 * applies once it is created.
	 */
	hide(): void {
		this.renderer.hide();
	}

	/**
	 * Updates the component props and sends them to the host.
	 *
	 * @remarks
	 * A key left out keeps its value. A key set to `undefined` is reset: its
	 * schema default applies again, an optional prop loses its value, and a
	 * required prop rejects the update. `null` is a value.
	 *
	 * Updates run in call order. One requested while `render()` is pending
	 * waits for the render to settle, so the host starts with the snapshot the
	 * render began with and then receives each update in turn.
	 *
	 * After the host is destroyed, an update is committed without being sent;
	 * a host that initializes again in that window starts with the latest props.
	 *
	 * @param newProps - Partial props object to merge with existing props
	 * @returns Resolves once the update is committed and, when a live host is
	 * connected, acknowledged
	 * @throws Error with the closed message once the instance closes, or
	 * with the schema's "Validation failed" message, an origin error or a
	 * transport error when the update runs
	 */
	async updateProps(newProps: Partial<Input>): Promise<void> {
		this.assertPropsUpdateActive();
		return this.applyPropsUpdate(newProps);
	}

	/**
	 * Applies a props update and synchronizes it to the host when connected.
	 * @internal
	 */
	private async applyPropsUpdate(newProps: Partial<Input>): Promise<void> {
		const hooks: ConsumerPropsUpdateHooks<P> = {
			assertActive: () => this.assertPropsUpdateActive(),
			resolveUrl: (nextProps) => this.resolveUrl(nextProps),
			resolveUrlOrigin: (url) => this.resolveUrlOrigin(url),
			assertStableRenderedOrigin: (nextHostOrigin) =>
				this.assertStableRenderedOrigin(nextHostOrigin),
			validateTransportProps: (props, hostOrigin) => {
				// Teardown clears the host origins, so a closed instance reports
				// itself closed before an origin is chosen.
				this.assertPropsUpdateActive();
				validatePropsForHostTransport(
					props,
					this.options.props,
					createDeliveryTarget(
						selectUpdateDeliveryOrigin(
							this.rendered,
							this.transport.getHostOrigin(),
							hostOrigin,
						),
						window.location.origin,
					),
				);
			},
			shouldSendPropsToHost: () => this.transport.canDeliverProps(),
			sendPropsUpdateToHost: (nextProps) =>
				this.transport.sendPropsUpdateToHost(nextProps, this.options.props),
			emitPropsUpdated: (nextProps) => {
				this.#emitter.emit(EVENT.PROPS, nextProps);
			},
		};

		await this.propsPipeline.updateProps({ ...newProps }, hooks);
	}

	/** Queued updates must recheck lifecycle state before running user code. @internal */
	private assertPropsUpdateActive(): void {
		if (this.isRenderCancelled()) {
			throw new ForgeFrameError(
				"CLOSED",
				"Cannot update props after the component has closed",
				this.renderFailure === undefined
					? undefined
					: { cause: this.renderFailure },
			);
		}
	}

	/**
	 * Prevents origin changes after render for security and routing consistency.
	 * @internal
	 */
	private assertStableRenderedOrigin(nextHostOrigin: string): void {
		const openedHostOrigin = this.transport.openedHostOrigin;

		if (openedHostOrigin && nextHostOrigin !== openedHostOrigin) {
			throw new ForgeFrameError(
				"ORIGIN_REJECTED",
				`Cannot change component URL origin after render (from "${openedHostOrigin}" to "${nextHostOrigin}")`,
			);
		}
	}

	/** Returns the browser-verified origin of the connected host window, if any. @internal */
	getVerifiedHostOrigin(): string | null {
		return this.transport.activeHostOrigin;
	}

	/** Returns the origin this instance opened its host at, before verification. @internal */
	getOpenedHostOrigin(): string | null {
		return this.transport.openedHostOrigin;
	}

	/** Returns the component's `peers` option. @internal */
	getPeers(): PeersOption {
		return this.options.peers;
	}

	/**
	 * Normalizes component options with default values.
	 * @internal
	 */
	private normalizeOptions(options: ComponentOptions<P>): NormalizedOptions<P> {
		const { exports: exportsSchema, ...rest } = options;
		return {
			...rest,
			props: options.props ?? (EMPTY_PROP_DEFINITIONS as PropsDefinition<P>),
			context: options.context ?? CONTEXT.IFRAME,
			dimensions: options.dimensions ?? { width: "100%", height: "100%" },
			initTimeout: options.initTimeout ?? 10000,
			fadeDuration: options.fadeDuration ?? FADE_DURATION_MS,
			exportsSchema,
		};
	}

	/**
	 * Resolves the host URL from static or function options.
	 *
	 * @remarks
	 * A render has just checked the current props. They are checked again only
	 * when the component `validate` may have changed them since, or a `url`
	 * function is about to read them.
	 * @internal
	 */
	private resolveUrl(props?: P): string {
		if (
			props === undefined &&
			(typeof this.options.url === "function" || this.options.validate)
		) {
			this.propsPipeline.revalidateSchemaValues();
		}
		const resolvedProps = props ?? this.propsPipeline.props;
		return typeof this.options.url === "function"
			? this.options.url(resolvedProps)
			: this.options.url;
	}

	/**
	 * Resolves dimensions from static or function options.
	 *
	 * @remarks
	 * An iframe with static dimensions skips the check, because
	 * `buildWindowName()` checks the props before any user code reads them. A
	 * popup runs its templates without that later check, so it keeps this one.
	 * @internal
	 */
	private resolveDimensions(): Dimensions {
		if (
			typeof this.options.dimensions === "function" ||
			this.renderer.context !== CONTEXT.IFRAME
		) {
			this.propsPipeline.revalidateSchemaValues();
		}
		if (typeof this.options.dimensions !== "function")
			return this.options.dimensions;
		const dimensions = this.options.dimensions(this.propsPipeline.props);
		assertDimensions("create() dimensions", dimensions);
		return dimensions;
	}

	/**
	 * Resolves a URL to an origin, supporting relative URLs.
	 * @internal
	 */
	private resolveUrlOrigin(url: string): string {
		return resolveComponentHostUrl(
			url,
			document.baseURI,
			this.options.hostOrigins,
		).origin;
	}

	/**
	 * Creates and displays the prerender (loading) content. A popup shows its
	 * own once it is open.
	 * @internal
	 */
	private async prerender(): Promise<void> {
		this.#emitter.emit(EVENT.PRERENDER, undefined);
		this.assertRenderActive();
		await this.renderer.prerender(
			() => this.buildWindowName(),
			() => this.assertRenderActive(),
		);
		if (this.renderer.context === CONTEXT.IFRAME) this.emitPrerendered();
	}

	/** Reports that the loading content is in place. @internal */
	private emitPrerendered(): void {
		this.#emitter.emit(EVENT.PRERENDERED, undefined);
		this.assertRenderActive();
	}

	/**
	 * Opens the host window (iframe or popup).
	 * @internal
	 */
	private async open(baseUrl: string): Promise<void> {
		const openedHostOrigin = this.resolveUrlOrigin(baseUrl);

		this.transport.attachHostWindow(
			this.renderer.open({
				assertActive: () => this.assertRenderActive(),
				onPopupLoadingShown: () => this.emitPrerendered(),
				buildUrl: () => this.buildUrl(baseUrl),
				buildBodyParams: () => this.buildBodyParams(baseUrl),
				buildWindowName: () => this.buildWindowName(),
				onPopupClose: () => {
					// A popup with props may have called a function just before it closed.
					// When this page was busy, that message is still queued, so it goes
					// first.
					void this.closeFromOutside(this.transport.hostHasProps);
				},
				// Both are this page's own doing, so a pending render is cancelled.
				onPageHide: () => {
					void this.close();
				},
				onIframeRemoved: () => {
					void this.close();
				},
				onPostFrameLost: () => this.reportPostFrameLost(),
				registerCleanup: (cleanupFn) => {
					this.cleanup.register(cleanupFn);
				},
			}),
			openedHostOrigin,
			() => this.renderer.iframe?.contentWindow ?? null,
		);
	}

	/** Reports a moved POST iframe, which cannot reload its host, unless closing. @internal */
	private reportPostFrameLost(): void {
		if (this.isRenderCancelled()) return;
		this.transport.failHost(
			new ForgeFrameError(
				"CLOSED",
				`The iframe of component "${this.options.tag}" was moved in the document, which reloads it, and its bodyParam POST cannot be repeated. Close the instance and render a new one.`,
			),
			(error) => this.#emitter.emit(EVENT.ERROR, error),
		);
	}

	/**
	 * Builds the URL for the host window including query parameters.
	 * @internal
	 */
	private buildUrl(baseUrl: string): string {
		this.propsPipeline.revalidateSchemaValues();
		const queryParams = propsToRequestParams(
			this.propsPipeline.props,
			this.options.props,
			this.resolveUrlOrigin(baseUrl),
			"queryParam",
		);
		return appendComponentQuery(baseUrl, queryParams.toString());
	}

	/**
	 * Builds POST body parameters from props marked with bodyParam.
	 * @internal
	 */
	private buildBodyParams(baseUrl: string): URLSearchParams {
		this.propsPipeline.revalidateSchemaValues();
		return propsToRequestParams(
			this.propsPipeline.props,
			this.options.props,
			this.resolveUrlOrigin(baseUrl),
			"bodyParam",
		);
	}

	/**
	 * Builds the window.name payload for the host window.
	 * @internal
	 */
	private buildWindowName(): string {
		// Dimension and URL functions run user code after the previous check
		// and can mutate prop values, so recheck them before the
		// host window is created.
		this.propsPipeline.revalidateSchemaValues();
		return this.transport.buildWindowName({
			tag: this.options.tag,
			context: this.renderer.context,
		});
	}

	/**
	 * Waits for the host to send the init message.
	 * @internal
	 */
	private async waitForHost(): Promise<void> {
		await this.transport.waitForHost(
			this.options.initTimeout,
			this.options.tag,
			(error) => {
				if (!this.isRenderCancelled()) {
					this.#emitter.emit(EVENT.ERROR, error);
				}
			},
			(start) => this.renderer.watchHostLoading(start),
		);
	}

	/** Returns an error describing intentional cancellation of an in-flight render. @internal */
	private createRenderCancellationError(): Error {
		// Only this page's own close() cancels; a host or user close means the
		// other window is gone.
		return this.closedFromOutside
			? new ForgeFrameError(
					"CLOSED",
					`Component "${this.options.tag}" was closed by its host or the user before rendering completed`,
				)
			: new ForgeFrameError(
					"CANCELLED",
					`Component "${this.options.tag}" was closed before rendering completed`,
				);
	}

	/** Returns whether close/destroy has cancelled the active render operation. @internal */
	private isRenderCancelled(): boolean {
		return this.closePromise !== null || this.destroyed;
	}

	/** Stops a cancelled render before it can advance to another lifecycle stage. @internal */
	private assertRenderActive(): void {
		if (!this.isRenderCancelled()) {
			return;
		}

		this.teardownRenderResources();
		throw this.createRenderCancellationError();
	}

	/**
	 * Sets up message handlers for host communication.
	 * @internal
	 */
	private setupMessageHandlers(): void {
		this.transport.setupMessageHandlers({
			onBootstrap: (source, resetLocalReferences) =>
				this.propsPipeline.readCurrentProps((props) => {
					this.assertPropsUpdateActive();
					const propsForHost = getPropsForHost(
						props,
						this.options.props,
						createDeliveryTarget(source.domain, window.location.origin),
					);
					return {
						props: this.transport.serializePropsForHost(
							propsForHost as Record<string, unknown>,
							{ resetLocalReferences },
						),
					};
				}),
			onReconnect: () => {
				this.exports = undefined;
			},
			onOutdatedProps: () => void this.sendCurrentProps(),
			onClose: async () => this.closeFromOutside(),
			onResize: (dimensions, isContent) =>
				this.resizeForHost(
					isContent ? this.renderer.fitContent(dimensions) : dimensions,
				),
			onFocus: () => this.focus(),
			onShow: () => this.show(),
			onHide: () => this.hide(),
			onError: (error) => this.#emitter.emit(EVENT.ERROR, error),
			onExport: (exports) => this.acceptExports(exports),
			onGetPeers: (request) => getPeerInstances(request),
		});
	}

	/** Brings a host page that is shown again up to date. No caller waits for it. @internal */
	private async sendCurrentProps(): Promise<void> {
		try {
			await this.propsPipeline.readCurrentProps(async (props) => {
				this.assertPropsUpdateActive();
				if (this.transport.needsCurrentProps(props))
					await this.transport.sendPropsUpdateToHost(props, this.options.props);
			});
		} catch (error) {
			if (!this.isRenderCancelled())
				this.#emitter.emit(EVENT.ERROR, normalizeError(error));
		}
	}

	/**
	 * Replaces `exports` with a verified host's export once it passes the
	 * `exports` schema. An invalid export keeps the previous exports, emits
	 * `error`, and rethrows so the host's `export()` rejects.
	 * @internal
	 */
	private acceptExports(exports: RemoteValue<Exports>): void {
		try {
			validateExports(this.options.exportsSchema, exports);
		} catch (error) {
			this.#emitter.emit(EVENT.ERROR, normalizeError(error));
			throw error;
		}
		this.exports = exports;
		this.#emitter.emit(EVENT.EXPORTS, exports);
	}

	/**
	 * Removes render artifacts, including resources created after destroy began.
	 * Safe to call repeatedly while an asynchronous render unwinds.
	 * @internal
	 */
	private teardownRenderResources(): void {
		this.renderer.destroy(this.transport.hostWindow);
		this.transport.resetHostWindow();
	}

	/**
	 * Destroys the component and cleans up all resources.
	 * @internal
	 */
	private async destroy(): Promise<void> {
		if (this.destroyPromise) return this.destroyPromise;
		const destroyTask = createDeferred<void>();
		this.destroyPromise = destroyTask.promise;
		void this.performDestroy().then(destroyTask.resolve, destroyTask.reject);
		return destroyTask.promise;
	}

	/** Sequences teardown, deregistration and notifications for one destruction task. */
	private async performDestroy(): Promise<void> {
		this.beginDestroy();
		this.teardownRenderResources();
		this.propsPipeline.abandonPending();

		await this.cleanup.cleanup();

		this.untrackInstance?.(this);
		this.#emitter.emit(EVENT.CLOSED, undefined);
		this.#emitter.dispose();
	}

	/** Marks destruction and rejects an outstanding handshake before teardown starts. */
	private beginDestroy(): void {
		this.destroyed = true;

		this.transport.rejectPendingInit(
			new ForgeFrameError(
				"CLOSED",
				`Component "${this.options.tag}" was destroyed before initialization completed`,
			),
		);
	}
}

/**
 * Whether a host's resize request took effect: a popup host resized its own
 * window while it is still connected, and an iframe only when one was mounted.
 * @internal
 */
function hostResizeApplied(
	outcome: ResizeOutcome,
	context: ContextType,
	hostConnected: boolean,
): boolean {
	return outcome === "resized" || (context === CONTEXT.POPUP && hostConnected);
}
