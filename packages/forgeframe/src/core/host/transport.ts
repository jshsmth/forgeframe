/**
 * @packageDocumentation
 * Host runtime messaging and handshake helpers.
 *
 * @remarks
 * This internal module owns the host messenger/function bridge pair, the
 * one-time INIT send, outbound control messages, and inbound PROPS message
 * registration for the host runtime.
 */

import {
	deserializeFunctions,
	FunctionBridge,
	serializeFunctions,
} from "../../communication/bridge";
import {
	Messenger,
	unexpectedWindowError,
} from "../../communication/messenger";
import {
	type HostSession,
	LOCAL_RELEASE,
	RemoteRelease,
} from "../../communication/release";
import {
	applicationWireError,
	toWireError,
} from "../../communication/wire-error";
import { CONTEXT, EVENT, MESSAGE_NAME } from "../../constants";
import { ForgeFrameError, hasErrorCode } from "../../errors";
import type { StandardSchemaV1 } from "../../props/schema";
import type { SerializedProps } from "../../props/types";
import { resizePopup } from "../../render/popup";
import type { GetPeerInstancesOptions, PeerInfo } from "../../types/runtime";
import type { Dimensions } from "../../types/utility";
import { assertDimensions } from "../../utils/dimension";
import { generateShortUID } from "../../utils/uid";
import { handlePromises } from "../../utils/wire-value";
import { waitForWindowFocus } from "../../window/helpers";
import type { HostBootstrapData } from "../../window/types";
import type { ContentSize } from "./auto-resize";
import { toHandshakeFailure } from "./handshake-failure";
import { assertPeerInstancesOptions } from "./peer-instances-options";
import type {
	HostTransportOptions,
	HostTransportPropsHandler,
	VerifiedMessageSource,
} from "./types";

/** Longest wait in `focus()` for this window to receive the consumer's focus. */
const FRAME_FOCUS_WAIT_MS = 500;

export class HostTransport {
	public messenger: Messenger;

	public bridge: FunctionBridge;

	#peerBridge: FunctionBridge;

	/** The consumer's version and features, from its BOOTSTRAP response. */
	public consumerRelease: RemoteRelease = new RemoteRelease();

	private destroyed = false;

	#initSent = false;

	#exportQueue: Promise<void> = Promise.resolve();
	private session: HostSession = {
		sessionId: generateShortUID(),
		...LOCAL_RELEASE,
	};

	constructor(private options: HostTransportOptions) {
		this.messenger = new Messenger(
			this.options.uid,
			window,
			window.location.origin,
			this.options.consumerOrigin,
		);
		if (this.options.context === CONTEXT.POPUP)
			this.messenger.tellWhenRestored(
				this.options.consumerWindow,
				this.options.consumerOrigin,
				this.session,
			);
		this.bridge = new FunctionBridge(this.messenger, (source) =>
			this.#isConsumerSource(source),
		);
		this.#peerBridge = new FunctionBridge(
			this.messenger,
			(source) => this.#isConsumerSource(source),
			MESSAGE_NAME.PEER_CALL,
		);
	}

	/** Whether a verified message came from the consumer window at its origin. */
	#isConsumerSource(source: VerifiedMessageSource): boolean {
		return (
			source.window === this.options.consumerWindow &&
			source.domain === this.options.consumerOrigin
		);
	}

	registerPropsHandler(handler: HostTransportPropsHandler): void {
		this.messenger.on<SerializedProps>(
			MESSAGE_NAME.PROPS,
			(serializedProps, source) => {
				if (!this.#isConsumerSource(source))
					throw unexpectedWindowError(MESSAGE_NAME.PROPS);
				return handler.applySerializedProps(serializedProps);
			},
		);
	}

	/** Sends INIT once the verified bootstrap completes; later calls do nothing. */
	sendInitOnce(): void {
		if (this.destroyed || this.#initSent) {
			return;
		}

		this.#initSent = true;
		void this.#sendInit();
	}

	async requestBootstrap(): Promise<HostBootstrapData> {
		const response = await this.#sendMessage<HostBootstrapData>(
			MESSAGE_NAME.BOOTSTRAP,
			this.session,
		);
		this.consumerRelease = new RemoteRelease(response);
		return response;
	}

	async close(): Promise<void> {
		await this.#sendMessage(MESSAGE_NAME.CLOSE, {});
	}

	async focus(): Promise<void> {
		window.focus();
		const ack = await this.#sendMessage<{ focused?: boolean } | undefined>(
			MESSAGE_NAME.FOCUS,
			{},
		);
		// Focus never arrives from a consumer page without focus. Otherwise its
		// frame focus can arrive after this acknowledgement.
		if (ack?.focused === false) return;
		// Before INIT the consumer keeps the iframe concealed, however long this waits.
		await waitForWindowFocus(window, FRAME_FOCUS_WAIT_MS, this.#initSent);
	}

	/** Resizes the iframe so that this content fits inside its border. */
	async fitContent(size: ContentSize): Promise<void> {
		await this.#sendMessage(MESSAGE_NAME.RESIZE, { ...size, content: true });
	}

	async resize(dimensions: Dimensions): Promise<void> {
		assertDimensions("host.resize()", dimensions);
		// The consumer cannot resize a cross-origin popup, so the popup resizes itself.
		if (this.options.context === CONTEXT.POPUP) resizePopup(window, dimensions);
		await this.#sendMessage(MESSAGE_NAME.RESIZE, dimensions);
	}

	async show(): Promise<void> {
		await this.#sendMessage(MESSAGE_NAME.SHOW, {});
	}

	async hide(): Promise<void> {
		await this.#sendMessage(MESSAGE_NAME.HIDE, {});
	}

	async reportError(error: Error): Promise<void> {
		await this.#sendMessage(MESSAGE_NAME.ERROR, applicationWireError(error));
	}

	/** Reports a failed start or INIT delivery on the host `error` event, keeping its code. */
	emitInitFailure(error: ForgeFrameError): void {
		this.options.event.emit(
			EVENT.ERROR,
			new ForgeFrameError(
				error.code,
				`Failed to initialize host component: ${error.message}`,
				{ cause: error },
			),
		);
	}

	/**
	 * Tells the consumer why initialization failed, so it can report the host's
	 * reason while the page may still retry. Teardown may follow immediately,
	 * so delivery is best effort.
	 */
	reportInitFailure(error: Error): void {
		if (this.destroyed) return;
		void this.#sendMessage(MESSAGE_NAME.ERROR, {
			message: `Host initialization failed: ${error.message}`,
			initFailed: true,
			code: toWireError(error).code,
		}).catch(() => undefined);
	}

	/** Queues an export; `schema` declares the call checks of its functions. */
	exportData<T>(exports: T, schema?: StandardSchemaV1): Promise<void> {
		handlePromises(exports);
		const operation = this.#exportQueue.then(() =>
			this.#sendExportBatch(exports, schema),
		);
		this.#exportQueue = operation.catch(() => undefined);
		return operation;
	}

	async #sendExportBatch<T>(
		exports: T,
		schema: StandardSchemaV1 | undefined,
	): Promise<void> {
		this.bridge.startBatch();
		let deliveryAttempted = false;
		try {
			const serialized = serializeFunctions(exports, this.bridge, schema);
			await this.#sendMessage(MESSAGE_NAME.EXPORT, serialized, () => {
				deliveryAttempted = true;
			});
			this.bridge.finishBatch();
		} catch (error) {
			if (exportMayBeStored(deliveryAttempted, error))
				this.bridge.finishBatch(true);
			else this.bridge.abortBatch();
			throw error;
		}
	}

	async getPeerInstances(
		options?: GetPeerInstancesOptions,
	): Promise<PeerInfo[]> {
		assertPeerInstancesOptions(options);
		const response = await this.#sendMessage<PeerInfo[] | undefined>(
			MESSAGE_NAME.GET_PEERS,
			{ options },
		);

		// The verified consumer built this list (consumer/peers.ts getPeerInstances);
		// deserializing replaces function references and keeps its shape.
		return deserializeFunctions(
			response ?? [],
			this.#peerBridge,
			this.options.consumerWindow,
			this.options.consumerOrigin,
		) as PeerInfo[];
	}

	destroy(): void {
		if (this.destroyed) {
			return;
		}

		this.destroyed = true;
		// The consumer's calls wait without a timeout, so tell it this session
		// ended; calls not yet dispatched would otherwise never be answered.
		try {
			this.messenger.post(
				this.options.consumerWindow,
				this.options.consumerOrigin,
				MESSAGE_NAME.TEARDOWN,
				{},
			);
		} catch {
			// The consumer window may already be closed.
		}
		this.messenger.destroy();
		this.bridge.destroy();
		this.#peerBridge.destroy();
	}

	async #sendInit(): Promise<void> {
		try {
			await this.options.beforeInit();
		} catch {
			// The coordinator reports a failed start; no INIT was attempted.
			return;
		}
		try {
			await this.#sendMessage(MESSAGE_NAME.INIT, {
				sessionId: this.session.sessionId,
			});
		} catch (error) {
			// Teardown rejects pending work; that is not an initialization failure.
			if (this.destroyed) return;
			this.emitInitFailure(toHandshakeFailure(error));
			console.error("Failed to send init message:", error);
		}
	}

	/** Sends to the consumer and resolves with its response. */
	async #sendMessage<Response>(
		name: string,
		data: unknown,
		onDeliveryAttempt?: () => void,
	): Promise<Response> {
		return this.messenger.send(
			this.options.consumerWindow,
			this.options.consumerOrigin,
			name,
			data,
			undefined,
			onDeliveryAttempt,
		);
	}
}

/**
 * Whether a failed export may still have reached the consumer's state, so its
 * callbacks must stay callable. A consumer that rejected the export with
 * `VALIDATION` kept its previous exports instead.
 */
function exportMayBeStored(
	deliveryAttempted: boolean,
	error: unknown,
): boolean {
	return deliveryAttempted && !hasErrorCode(error, "VALIDATION");
}
