/**
 * @packageDocumentation
 * Consumer transport subsystem module.
 *
 * @remarks
 * Owns consumer-side messaging, function bridging, trust management, and host
 * handshake concerns for embedded iframe and popup instances.
 */

import {
	deserializeFunctions,
	FunctionBridge,
	serializeFunctions,
} from "../../communication/bridge";
import {
	type MessageHandler,
	Messenger,
	unexpectedWindowError,
} from "../../communication/messenger";
import {
	type HostSession,
	LOCAL_RELEASE,
	RemoteRelease,
} from "../../communication/release";
import { errorFromWire, type WireError } from "../../communication/wire-error";
import type { ContextType } from "../../constants";
import { MESSAGE_NAME, PROTOCOL_VERSION } from "../../constants";
import { ForgeFrameError, hasErrorCode } from "../../errors";
import { createDeliveryTarget, getPropsForHost } from "../../props/normalize";
import { serializeProps } from "../../props/serialize";
import type { SerializedProps } from "../../props/types";
import type { PropsDefinition } from "../../types/props";
import type {
	GetPeerInstancesOptions,
	PeerInfo,
	RemoteValue,
} from "../../types/runtime";
import type { Dimensions } from "../../types/utility";
import { normalizeError } from "../../utils/error";
import {
	createDeferred,
	promiseTimeout,
	type TimeoutTrigger,
} from "../../utils/promise";
import { isWindowClosed, matchOrigin } from "../../window/helpers";
import { buildWindowName } from "../../window/name-payload";
import type { HostBootstrapData } from "../../window/types";
import type { ConsumerPeerRequest } from "./peers";
import type { NormalizedOptions } from "./types";

type VerifiedMessageSource = Parameters<MessageHandler>[1];

/**
 * Callbacks used by transport to map inbound host messages to component behavior.
 * @internal
 */
export interface ConsumerTransportHandlers<Exports> {
	onBootstrap: (
		source: VerifiedMessageSource,
		resetLocalReferences: boolean,
	) => Promise<HostBootstrapData>;
	onReconnect: () => void;
	/** The host page is shown again and may have old props. */
	onOutdatedProps: () => void;
	onClose: () => Promise<void>;
	/** `isContent` means the size is that of the content, without the frame's border. */
	onResize: (dimensions: Dimensions, isContent: boolean) => void;
	onFocus: () => void;
	onShow: () => void;
	onHide: () => void;
	onError: (error: Error) => void;
	onExport: (exports: RemoteValue<Exports>) => void;
	onGetPeers: (
		request: ConsumerPeerRequest,
	) => PeerInfo[] | Promise<PeerInfo[]>;
}

/**
 * Owns consumer transport concerns (messenger, function bridge, trust management, handshake).
 * @internal
 */
export class ConsumerTransport<
	P extends Record<string, unknown>,
	Exports = unknown,
> {
	/** Messenger for host communication. */
	public messenger: Messenger;

	/** Function bridge for serializing callable props across windows. */
	public bridge: FunctionBridge;

	/** Peer relays have a lifetime independent of consumer prop batches. */
	#peerBridge: FunctionBridge;

	/** Connected host window reference. */
	public hostWindow: Window | null = null;

	/** Origin of currently opened host content. */
	public openedHostOrigin: string | null = null;

	/** Browser-verified origin of the initialized host window. */
	public activeHostOrigin: string | null = null;

	/**
	 * The static URL origin the messenger trusts when `hostOrigins` is not
	 * configured; `null` while `hostOrigins` is the whole trust policy.
	 */
	public staticUrlTrustedOrigin: string | null = null;

	/** Deferred host initialization handshake promise. */
	public initPromise: ReturnType<typeof createDeferred<void>> | null = null;

	/** The connected host's version and features, from its BOOTSTRAP request. */
	public hostRelease: RemoteRelease = new RemoteRelease();

	/** Whether host initialization handshake has completed. */
	public hostInitialized = false;

	/** Reads the window our own iframe holds now; `null` for a popup or a detached iframe. */
	#readFrameWindow: (() => Window | null) | undefined;

	/** Why the host can never answer again, until a new session proves otherwise. */
	#hostLoss: ForgeFrameError | null = null;

	/** Latest initialization failure the host reported during this handshake. */
	#hostInitFailure: Error | null = null;

	/** Whether the last update may not have reached the host, so it may have old props. */
	#hostPropsOutdated = false;

	/** The pages that refused a props snapshot, by session. */
	#refusals = new WeakMap<P, Set<string | null>>();

	/** The page that reported itself last, with or without its props. */
	#latestSessionId: string | null = null;
	/** The current page once it has its props. */
	#bootstrapSessionId: string | null = null;
	/** Keeps reset intent across bootstrap failures without admitting stale INIT messages. */
	#localReferenceSessionId: string | null = null;

	constructor(
		private uid: string,
		private options: NormalizedOptions<P>,
		private resolveUrlOrigin: (url: string) => string,
	) {
		const { hostOrigins, url } = this.options;
		this.staticUrlTrustedOrigin =
			hostOrigins === undefined && typeof url === "string"
				? this.resolveUrlOrigin(url)
				: null;
		// Unrendered instances never receive host messages, so listening waits
		// until host content opens.
		this.messenger = new Messenger(
			this.uid,
			window,
			window.location.origin,
			hostOrigins ?? this.staticUrlTrustedOrigin ?? undefined,
			false,
		);
		this.bridge = new FunctionBridge(this.messenger, (source) =>
			this.#isHostControlSource(source),
		);
		this.#peerBridge = new FunctionBridge(
			this.messenger,
			(source) => this.#isHostControlSource(source),
			MESSAGE_NAME.PEER_CALL,
		);
	}

	/**
	 * Ensures the messenger trusts the origin for a resolved host URL.
	 *
	 * @remarks
	 * A configured `hostOrigins` is the whole trust policy, and every resolved
	 * URL was checked against it. Without one the URL is static (`create()`
	 * requires `hostOrigins` for a function URL), and a relative URL's origin
	 * follows the document base, so the trusted origin moves with it.
	 */
	syncTrustedOriginForUrl(url: string): void {
		if (this.options.hostOrigins !== undefined) return;
		const origin = this.resolveUrlOrigin(url);
		const previousOrigin = this.staticUrlTrustedOrigin;
		if (previousOrigin && previousOrigin !== origin) {
			this.messenger.removeTrustedOrigin(previousOrigin);
		}

		this.messenger.addTrustedOrigin(origin);
		this.staticUrlTrustedOrigin = origin;
	}

	/**
	 * Returns the verified host origin, else the opened one, else `null`
	 * once teardown has cleared both.
	 */
	getHostOrigin(): string | null {
		return this.activeHostOrigin ?? this.openedHostOrigin;
	}

	/** Both live and end with the host's session. */
	get #bridges(): FunctionBridge[] {
		return [this.bridge, this.#peerBridge];
	}

	/** Whether the current host page has received its props, so it can call functions. */
	get hostHasProps(): boolean {
		return this.#bootstrapSessionId !== null;
	}

	/**
	 * Returns true when the host window is connected and not closed.
	 */
	isHostConnected(): boolean {
		return !isWindowClosed(this.hostWindow);
	}

	/**
	 * Whether an update has a live host session to reach. After the host's
	 * TEARDOWN only a new session's bootstrap snapshot can deliver it.
	 */
	canDeliverProps(): boolean {
		this.#followMovedFrame();
		return (
			this.isHostConnected() &&
			!this.bridge.isRemoteSessionEnded(this.hostWindow as Window)
		);
	}

	/**
	 * Serializes host props while keeping function bridge references in sync.
	 */
	serializePropsForHost(
		propsForHost: Record<string, unknown>,
		options?: { finishBatch?: boolean; resetLocalReferences?: boolean },
	): SerializedProps {
		if (options?.resetLocalReferences) this.bridge.clearLocal(true);
		this.bridge.startBatch();
		const finishBatch = options?.finishBatch ?? true;
		try {
			const serialized = serializeProps(
				propsForHost,
				this.bridge,
				this.options.props,
			);
			if (finishBatch) {
				this.bridge.finishBatch();
			}
			return serialized;
		} catch (error) {
			this.bridge.abortBatch();
			throw error;
		}
	}

	/**
	 * Reads the props snapshot a bootstrap request answers. A snapshot that
	 * cannot be sent, such as one holding a cycle, fails a pending
	 * handshake now with its reason: a host retrying on the same page would
	 * read the same props.
	 */
	async #readBootstrapSnapshot(
		handlers: ConsumerTransportHandlers<Exports>,
		source: VerifiedMessageSource,
		resetLocalReferences: boolean,
	): Promise<HostBootstrapData> {
		try {
			return await handlers.onBootstrap(source, resetLocalReferences);
		} catch (error) {
			// Unlike rejectPendingInit(), this keeps the host window's state;
			// waitForHost() releases the handshake.
			this.initPromise?.reject(normalizeError(error));
			throw error;
		}
	}

	/**
	 * Whether the current props can still help the page that is shown. Queued
	 * updates may have brought them, and a page refuses the same ones again.
	 */
	needsCurrentProps(props: P): boolean {
		return (
			this.#hostPropsOutdated &&
			!this.#refusals.get(props)?.has(this.#latestSessionId)
		);
	}

	/**
	 * Sends the current props snapshot to the host window when available.
	 */
	async sendPropsUpdateToHost(
		nextProps: P,
		propDefinitions: PropsDefinition<P>,
	): Promise<void> {
		// attachHostWindow() records the opened origin with the window, so a
		// connected window always has one.
		if (this.#hostLoss) throw this.#hostLoss;
		const hostOrigin = this.getHostOrigin();
		if (!this.hostWindow || isWindowClosed(this.hostWindow) || !hostOrigin) {
			return;
		}

		const propsForHost = getPropsForHost(
			nextProps,
			propDefinitions,
			createDeliveryTarget(hostOrigin, window.location.origin),
		);
		const serialized = this.serializePropsForHost(
			propsForHost as Record<string, unknown>,
			{ finishBatch: false },
		);

		const session = this.#latestSessionId;
		let deliveryAttempted = false;
		try {
			await this.messenger.send(
				this.hostWindow,
				hostOrigin,
				MESSAGE_NAME.PROPS,
				serialized,
				undefined,
				() => {
					deliveryAttempted = true;
				},
			);
			// An update to a page that was replaced says nothing about the new one.
			if (session === this.#latestSessionId) this.#hostPropsOutdated = false;
			this.bridge.finishBatch();
		} catch (error) {
			const refused = deliveryAttempted && hasErrorCode(error, "VALIDATION");
			if (refused)
				this.#refusals.set(
					nextProps,
					(this.#refusals.get(nextProps) ?? new Set()).add(session),
				);
			this.#hostPropsOutdated = !refused;
			// The host may hold the callbacks of an update it did not refuse.
			if (deliveryAttempted && !refused) this.bridge.finishBatch(true);
			else this.bridge.abortBatch();
			throw error;
		}
	}

	/**
	 * Builds the window.name channel metadata for host initialization.
	 *
	 * @remarks
	 * Props and child definitions never travel in `window.name`; the host
	 * receives them through the verified bootstrap.
	 */
	buildWindowName(options: { tag: string; context: ContextType }): string {
		return buildWindowName({
			uid: this.uid,
			tag: options.tag,
			protocolVersion: PROTOCOL_VERSION,
			context: options.context,
			consumerDomain: window.location.origin,
		});
	}

	/**
	 * Waits for the host to send the initialization handshake.
	 *
	 * @param trigger - Decides when `timeout` starts to run; at once by default
	 */
	async waitForHost(
		timeout: number,
		tag: string,
		onError: (error: Error) => void,
		trigger?: TimeoutTrigger,
	): Promise<void> {
		if (this.hostInitialized) {
			return;
		}

		const initPromise = createDeferred<void>();
		this.initPromise = initPromise;

		try {
			await promiseTimeout(
				initPromise.promise,
				timeout,
				() =>
					// A host from an older major refuses this version's window name and never replies,
					// so the timeout is the only place to suggest a version mismatch.
					new ForgeFrameError(
						"INIT_TIMEOUT",
						`Host component "${tag}" (uid: ${this.uid}) did not initialize within ${timeout}ms. ` +
							(this.#hostInitFailure?.message ??
								"Check that the host page loads correctly and calls the initialization code, " +
									"and that consumer and host run the same ForgeFrame major version."),
						this.#hostInitFailure
							? { cause: this.#hostInitFailure }
							: undefined,
					),
				trigger,
			);
		} catch (err) {
			onError(normalizeError(err));
			throw err;
		} finally {
			if (this.initPromise === initPromise) {
				this.initPromise = null;
				// A reported reason belongs to this handshake only.
				this.#hostInitFailure = null;
			}
		}
	}

	/**
	 * Sets up host message handlers.
	 */
	setupMessageHandlers(handlers: ConsumerTransportHandlers<Exports>): void {
		this.#onHostControl<HostSession>(
			MESSAGE_NAME.BOOTSTRAP,
			async (data, source) => {
				if (!data || typeof data.sessionId !== "string" || !data.sessionId) {
					throw new ForgeFrameError(
						"VALIDATION",
						"Invalid host bootstrap request",
					);
				}
				const resetLocalReferences =
					this.#localReferenceSessionId !== null &&
					this.#localReferenceSessionId !== data.sessionId;
				this.hostInitialized = false;
				this.#bootstrapSessionId = null;
				this.#startHostSession(data, source, handlers);
				if (resetLocalReferences) this.#endReplacedSession(source.window);
				const snapshot = await this.#readBootstrapSnapshot(
					handlers,
					source,
					resetLocalReferences,
				);
				// Back can show an earlier page while this one waits for its props. This
				// one gets its answer, and RESTORED, once Forward shows it again.
				if (this.#latestSessionId === data.sessionId) {
					this.#hostPropsOutdated = false;
					this.#acceptHostSession(data.sessionId);
				}
				return { ...snapshot, ...LOCAL_RELEASE };
			},
		);
		this.messenger.on<HostSession>(MESSAGE_NAME.RESTORED, (data, source) => {
			if (!this.#isHostControlSource(source) || !data?.sessionId) return;
			if (data.sessionId !== this.#bootstrapSessionId) {
				this.#startHostSession(data, source, handlers);
				this.#endReplacedSession(source.window);
				this.#acceptHostSession(data.sessionId);
				this.#hostPropsOutdated = true;
			}
			this.messenger.repeatPending(source.window);
			if (this.#hostPropsOutdated) handlers.onOutdatedProps();
		});
		this.#onHostControl<{ sessionId?: string }>(
			MESSAGE_NAME.INIT,
			(data, source) => {
				// buildWindowName() always precedes the host window, so INIT is
				// accepted only for the current verified bootstrap session.
				if (
					!this.#bootstrapSessionId ||
					data?.sessionId !== this.#bootstrapSessionId
				) {
					throw new ForgeFrameError(
						"CLOSED",
						"The consumer no longer expects this host session",
					);
				}
				this.activeHostOrigin = source.domain;
				this.hostInitialized = true;
				for (const bridge of this.#bridges)
					bridge.resumeRemoteSession(source.window);
				if (this.initPromise) {
					this.initPromise.resolve();
				}

				return { success: true };
			},
		);

		this.#onHostControl(MESSAGE_NAME.TEARDOWN, (_data, source) => {
			// Calls into the destroyed runtime, queued or running, are never answered.
			this.#endRemoteSession(
				source.window,
				"Host was destroyed before the call completed",
			);
			return { success: true };
		});

		this.#onHostControl(MESSAGE_NAME.CLOSE, async () => {
			await handlers.onClose();
			return { success: true };
		});

		this.#onHostControl<Dimensions & { content?: boolean }>(
			MESSAGE_NAME.RESIZE,
			async ({ content, ...dimensions }) => {
				handlers.onResize(dimensions, content === true);
				return { success: true };
			},
		);

		this.#onHostControl(MESSAGE_NAME.FOCUS, async () => {
			handlers.onFocus();
			// An unfocused page cannot pass focus on, so the host need not wait for it.
			return { success: true, focused: document.hasFocus() };
		});

		this.#onHostControl(MESSAGE_NAME.SHOW, async () => {
			handlers.onShow();
			return { success: true };
		});

		this.#onHostControl(MESSAGE_NAME.HIDE, async () => {
			handlers.onHide();
			return { success: true };
		});

		this.#onHostControl<
			WireError & {
				initFailed?: boolean;
			}
		>(MESSAGE_NAME.ERROR, async (errorData) => {
			// Only an initialization failure carries a code; a `reportError()` notice
			// has none, so it arrives as a plain Error.
			const error = errorFromWire(errorData);
			// The host can still retry initialization on the same page, so a
			// pending handshake keeps waiting and reports this reason once, at
			// its timeout. Outside a handshake the failure is reported now.
			if (errorData.initFailed === true && this.initPromise) {
				this.#hostInitFailure = error;
			} else {
				handlers.onError(error);
			}
			return { success: true };
		});

		this.#onHostControl<unknown>(
			MESSAGE_NAME.EXPORT,
			async (exports, source) => {
				// The host-control guard has matched source.window to hostWindow.
				handlers.onExport(
					deserializeFunctions(
						exports,
						this.bridge,
						source.window,
						source.domain,
						this.options.exportsSchema,
					) as RemoteValue<Exports>,
				);
				return { success: true };
			},
		);

		this.#onHostControl<{ options?: GetPeerInstancesOptions } | undefined>(
			MESSAGE_NAME.GET_PEERS,
			async (request, source) => {
				// Scope discovery to this instance, its own peers setting and the
				// browser-verified host origin; claimed uid/tag fields could
				// otherwise reach other origins' exports.
				const peers = await handlers.onGetPeers({
					uid: this.uid,
					tag: this.options.tag,
					peers: this.options.peers,
					hostOrigin: source.domain,
					allTags: request?.options?.allTags === true,
				});
				this.#peerBridge.startBatch("append");
				try {
					const serialized = serializeFunctions(peers, this.#peerBridge);
					// Repeated discovery and prop updates must preserve held peer snapshots.
					this.#peerBridge.finishBatch(true);
					return serialized;
				} catch (error) {
					this.#peerBridge.abortBatch();
					throw error;
				}
			},
		);
	}

	/**
	 * Lets the page that reports itself be called, and records its release. An
	 * update sent before the page has its props must already go to its origin,
	 * and the page can export before it has them. What another page left must not
	 * count as this one's, so it goes first.
	 */
	#startHostSession(
		data: HostSession,
		source: VerifiedMessageSource,
		handlers: ConsumerTransportHandlers<Exports>,
	): void {
		if (this.#latestSessionId !== data.sessionId) {
			this.bridge.clearRemote();
			this.#peerBridge.clearLocal();
			handlers.onReconnect();
		}
		this.#latestSessionId = data.sessionId;
		this.activeHostOrigin = source.domain;
		this.#hostLoss = null;
		this.hostRelease = new RemoteRelease(data);
		for (const bridge of this.#bridges)
			bridge.resumeRemoteSession(source.window);
	}

	/** Rejects calls to a window whose session ended, its peers' calls too. */
	#endRemoteSession(hostWindow: Window, message: string): void {
		for (const bridge of this.#bridges)
			bridge.endRemoteSession(hostWindow, message);
	}

	/** Settles what waits for a page that another page of the window replaced. */
	#endReplacedSession(hostWindow: Window): void {
		for (const bridge of this.#bridges) {
			bridge.clearCallFunctions();
			// Calls into the replaced host session can never be answered.
			bridge.rejectRemoteCalls(
				hostWindow,
				new ForgeFrameError(
					"CLOSED",
					"Host reconnected before the call completed",
				),
			);
		}
		// A props update still waiting may never be answered either, but the
		// snapshot that the new page gets already carries it, so it counts as
		// delivered and the snapshot no longer waits behind it.
		this.messenger.resolvePending(MESSAGE_NAME.PROPS, { success: true });
	}

	/** Makes a page's session the current one. */
	#acceptHostSession(sessionId: string): void {
		this.#bootstrapSessionId = sessionId;
		this.#localReferenceSessionId = sessionId;
	}

	/**
	 * Registers a host-control message handler behind the opened-window source guard.
	 */
	#onHostControl<T = unknown, R = unknown>(
		name: string,
		handler: MessageHandler<T, R>,
	): void {
		this.messenger.on<T, R>(name, (data, source) => {
			if (!this.#isHostControlSource(source)) throw unexpectedWindowError(name);
			return handler(data, source);
		});
	}

	/**
	 * Returns true when a lifecycle/control message came from the opened host window.
	 */
	#isHostControlSource(source: VerifiedMessageSource): boolean {
		if (source.window !== this.hostWindow) this.#followMovedFrame();
		// attachHostWindow() records the opened origin with the window, and
		// resetHostWindow() clears both.
		return Boolean(
			this.hostWindow &&
				this.openedHostOrigin &&
				source.window === this.hostWindow &&
				matchOrigin(
					this.options.hostOrigins ?? this.openedHostOrigin,
					source.domain,
				),
		);
	}

	/**
	 * Follows our own iframe into the new window the browser gives it when the
	 * page moves it to another parent. The new document then reconnects as it
	 * does after a reload.
	 *
	 * @remarks
	 * The window comes from the iframe element this instance created, never from
	 * a message, so a message is still accepted only from that iframe's window.
	 * The new document's origin is unverified until its BOOTSTRAP.
	 */
	#followMovedFrame(): void {
		const frameWindow = this.#readFrameWindow?.();
		if (!this.hostWindow || !frameWindow || frameWindow === this.hostWindow)
			return;
		this.#endRemoteSession(
			this.hostWindow,
			"The host's iframe was moved before the call completed",
		);
		this.hostWindow = frameWindow;
		this.activeHostOrigin = null;
		this.hostInitialized = false;
		this.hostRelease = new RemoteRelease();
		this.#bootstrapSessionId = null;
	}

	/**
	 * Records that the host is gone for good. A pending handshake rejects now;
	 * otherwise the failure is reported. A props update still waiting for an
	 * answer, and later ones, reject with it.
	 */
	failHost(error: ForgeFrameError, onError: (error: Error) => void): void {
		const previousWindow = this.hostWindow;
		this.#followMovedFrame();
		this.#hostLoss = error;
		for (const target of [previousWindow, this.hostWindow])
			if (target)
				this.messenger.rejectPending(MESSAGE_NAME.PROPS, target, error);
		if (this.initPromise) this.initPromise.reject(error);
		else onError(error);
	}

	/**
	 * Records opened host content and the origin it was opened at, then starts
	 * listening for its messages. Unrendered instances never listen.
	 *
	 * @param readFrameWindow - Reads the current window of the instance's iframe
	 */
	attachHostWindow(
		hostWindow: Window | null,
		openedHostOrigin: string,
		readFrameWindow?: () => Window | null,
	): void {
		this.openedHostOrigin = openedHostOrigin;
		this.hostWindow = hostWindow;
		this.#readFrameWindow = readFrameWindow;
		this.#hostLoss = null;
		if (hostWindow) this.messenger.listen();
	}

	/**
	 * Clears render-owned window and origin bookkeeping after resource teardown.
	 * The caller remains responsible for closing windows and destroying transport resources.
	 */
	resetHostWindow(): void {
		this.hostWindow = null;
		this.openedHostOrigin = null;
		this.activeHostOrigin = null;
		this.hostRelease = new RemoteRelease();
		// staticUrlTrustedOrigin stays: it mirrors the messenger's trust, which
		// the next render's syncTrustedOriginForUrl() replaces.
	}

	/**
	 * Rejects an outstanding host handshake and forgets host initialization,
	 * so a destroyed instance never reports a ready host.
	 */
	rejectPendingInit(error: Error): void {
		this.initPromise?.reject(error);
		this.initPromise = null;
		this.hostInitialized = false;
	}

	/**
	 * Destroys transport resources.
	 */
	destroy(): void {
		this.messenger.destroy();
		for (const bridge of this.#bridges) bridge.destroy();
	}
}
