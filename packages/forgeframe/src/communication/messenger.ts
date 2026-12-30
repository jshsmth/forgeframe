import { MESSAGE_NAME, MESSAGE_TYPE, VERSION } from "../constants";
import { ForgeFrameError } from "../errors";
import type { OriginMatcher } from "../types/utility";
import { normalizeError } from "../utils/error";
import { isOpaqueOrigin } from "../utils/origin";
import {
	compileWildcardOriginPattern,
	testRegExpStateless,
} from "../utils/origin-pattern";
import { createDeferred, type Deferred } from "../utils/promise";
import { generateShortUID } from "../utils/uid";
import { isWindowClosed } from "../window/helpers";
import { watchPageCache } from "../window/page-cache";
import {
	createRequestMessage,
	createResponseMessage,
	deserializeMessage,
	serializeMessage,
} from "./protocol";
import { createRequestIds, ReceivedRequests } from "./received-requests";
import type { HostSession } from "./release";
import type { Message } from "./types";
import { errorFromWire, toWireError, type WireError } from "./wire-error";

/**
 * Handler function for incoming messages.
 *
 * @remarks
 * `source.uid` identifies the shared component channel. `source.domain` and
 * `source.window` are taken from the browser's `MessageEvent` rather than the
 * message's claimed source metadata.
 *
 * @typeParam T - The expected data type of incoming messages
 * @typeParam R - The return type of the handler
 * @internal
 */
export type MessageHandler<T = unknown, R = unknown> = (
	data: T,
	source: { uid: string; domain: string; window: Window },
) => R | Promise<R>;

/**
 * Tracks a pending request awaiting response.
 * @internal
 */
interface PendingRequest {
	name: string;
	deferred: Deferred<unknown>;
	/** How long to wait for the answer; `null` waits until it arrives. */
	timeoutMs: number | null;
	timeout: ReturnType<typeof setTimeout> | undefined;
	targetWin: Window;
	expectedOrigin: string;
	/** Kept to send the same request again; see {@link Messenger} on kept pages. */
	serialized: string;
}

/**
 * An answer that waits until the browser restores this page. The other window
 * asks again only when its own page was kept too. A popup that visits a bank
 * page and comes back was kept alone, so its answers must not be lost.
 */
interface HeldResponse {
	targetWin: Window;
	origin: string;
	serialized: string;
}

function isPendingResponseSourceMatch(
	pending: PendingRequest,
	sourceWin: Window,
	origin: string,
): boolean {
	return sourceWin === pending.targetWin && origin === pending.expectedOrigin;
}

/** Refuses a request from a window that may not make it. @internal */
export function unexpectedWindowError(name: string): ForgeFrameError {
	return new ForgeFrameError(
		"ORIGIN_REJECTED",
		`The "${name}" request was rejected, because it came from an unexpected window`,
	);
}

/** Timeouts this messenger raised itself, never errors received from a peer. */
const acknowledgementTimeouts = new WeakSet<Error>();

/** Rejects a request the other window never answered as `CLOSED`. */
function createAcknowledgementTimeout(name: string, timeout: number): Error {
	const error = new ForgeFrameError(
		"CLOSED",
		`Message "${name}" timed out after ${timeout}ms`,
	);
	acknowledgementTimeouts.add(error);
	return error;
}

/**
 * Whether an error is a messenger's own timeout waiting for an answer, as
 * opposed to a `CLOSED` error the other window sent back.
 * @internal
 */
export function isAcknowledgementTimeout(error: unknown): error is Error {
	return error instanceof Error && acknowledgementTimeouts.has(error);
}

/**
 * Longest wait for an answer from a window that reports itself closed.
 *
 * @remarks
 * `closed` turns true at `window.close()`, while a Chromium or WebKit window
 * can still answer, so such a request is shortened rather than refused.
 */
const CLOSED_WINDOW_TIMEOUT_MS = 1000;

/** Caps a request's timeout when its target reports itself closed. */
function resolveRequestTimeout(
	timeout: number | null,
	targetClosed: boolean,
): number | null {
	if (!targetClosed) return timeout;
	return Math.min(
		timeout ?? CLOSED_WINDOW_TIMEOUT_MS,
		CLOSED_WINDOW_TIMEOUT_MS,
	);
}

/**
 * Resolves a message target to the exact origin that receives it and answers.
 * URL-like targets normalize to their origin, as `postMessage` does.
 * @throws If the target is not an absolute URL, including the `"*"` wildcard
 * and the `"/"` same-origin token, or if its origin is opaque, as for
 * `data:` and `about:` URLs, which no window can be addressed by.
 */
function resolveTargetOrigin(target: string, name: string): string {
	let origin: string;
	try {
		origin = new URL(target).origin;
	} catch {
		throw new ForgeFrameError(
			"VALIDATION",
			`Cannot send "${name}": target origin "${target}" is not an absolute URL`,
		);
	}
	if (isOpaqueOrigin(origin)) {
		throw new ForgeFrameError(
			"ORIGIN_REJECTED",
			`Cannot send "${name}": target origin "${target}" is opaque`,
		);
	}
	return origin;
}

/**
 * Cross-domain messenger using postMessage.
 *
 * @remarks
 * This class provides a request/response communication layer over the
 * browser's postMessage API. It handles message serialization, timeouts,
 * and response correlation.
 *
 * A browser can lose messages while it keeps the page in the back/forward
 * cache, and timers can run out before the answers that waited with them are
 * read. While the page is kept, the messenger therefore posts nothing and lets
 * no timeout run. Once it is restored, it sends every unanswered request again
 * under its ID and starts the timeouts anew. A popup also tells the window that
 * opened it, whose own page was shown all along, so that it does the same. The
 * receiver runs a request once and repeats its answer.
 *
 * @internal
 */
export class Messenger {
	private pending = new Map<string, PendingRequest>();

	private handlers = new Map<string, MessageHandler>();

	private listener: ((event: MessageEvent) => void) | null = null;

	private destroyed = false;

	private readonly nextRequestId = createRequestIds(generateShortUID());

	private readonly received = new ReceivedRequests();

	/** Answers held while the browser keeps this page; `null` while it is shown. */
	private heldResponses: HeldResponse[] | null = null;

	private stopWatchingPageCache: (() => void) | undefined;

	/** The window to tell when this page is shown again, and what to tell it. */
	private restoreListener:
		| { win: Window; origin: string; notice: HostSession }
		| undefined;

	private allowedOrigins: Set<string> = new Set();

	private allowedOriginPatterns: RegExp[] = [];

	/** The channel UID as it appears inside a serialized message. */
	private encodedUid: string;

	/**
	 * Creates a new Messenger instance.
	 *
	 * @remarks
	 * The messenger trusts its own origin, unless that origin is opaque
	 * (`"null"`): every opaque document serializes the same way, so trusting it
	 * would admit any sandboxed frame.
	 *
	 * @param channelUid - Component channel identifier shared by the paired consumer and host messengers
	 * @param win - The window to listen for messages on
	 * @param origin - The origin of this messenger
	 * @param trustedOrigins - Optional origins to trust for incoming messages
	 * @param listenImmediately - Whether to attach the message listener now; otherwise call {@link Messenger.listen}
	 */
	constructor(
		private channelUid: string,
		private win: Window = window,
		private origin: string = window.location.origin,
		trustedOrigins?: OriginMatcher,
		listenImmediately = true,
	) {
		this.encodedUid = JSON.stringify(channelUid).slice(1, -1);
		if (!isOpaqueOrigin(origin)) this.allowedOrigins.add(origin);

		if (trustedOrigins) {
			this.addTrustedOrigin(trustedOrigins);
		}

		if (listenImmediately) this.listen();
	}

	/** Names the window to tell when the browser shows this page again. */
	tellWhenRestored(win: Window, origin: string, notice: HostSession): void {
		this.restoreListener = { win, origin, notice };
	}

	/**
	 * Attaches the message listener once; later calls and calls after
	 * {@link Messenger.destroy} do nothing.
	 */
	listen(): void {
		if (this.listener || this.destroyed) return;
		this.listener = (event: MessageEvent) => {
			const admitted = this.readTrustedMessage(event);
			if (admitted)
				void this.handleMessage(
					admitted.message,
					admitted.sourceWin,
					event.origin,
				);
		};
		this.win.addEventListener("message", this.listener);
		this.stopWatchingPageCache = watchPageCache(
			this.win,
			() => this.suspend(),
			() => this.resume(),
		);
	}

	/** Holds messages and stops the timeouts while the browser keeps this page. */
	private suspend(): void {
		this.heldResponses = [];
		for (const pending of this.pending.values()) clearTimeout(pending.timeout);
	}

	/**
	 * Sends what was held, and lets both windows send what may be lost. The
	 * notice goes first: a held message can make the other window send a new
	 * request, and its lost ones must arrive before that.
	 */
	private resume(): void {
		const responses = this.heldResponses ?? [];
		this.heldResponses = null;
		if (this.restoreListener)
			this.post(
				this.restoreListener.win,
				this.restoreListener.origin,
				MESSAGE_NAME.RESTORED,
				this.restoreListener.notice,
			);
		for (const { targetWin, origin, serialized } of responses)
			this.postResponse(targetWin, origin, serialized);
		this.repeatPending();
	}

	/**
	 * Sends the unanswered requests again, or only those to one window. They go
	 * in the order they were made, which {@link ReceivedRequests} depends on.
	 */
	repeatPending(targetWin?: Window): void {
		// While this page is kept too, it sends them once it is restored itself.
		if (this.heldResponses) return;
		for (const [id, pending] of this.pending) {
			if (targetWin && pending.targetWin !== targetWin) continue;
			clearTimeout(pending.timeout);
			this.dispatchRequest(id, pending);
		}
	}

	/** Posts a request and starts its timeout; one that cannot be posted rejects. */
	private dispatchRequest(id: string, pending: PendingRequest): void {
		const { name, timeoutMs, targetWin, expectedOrigin, serialized } = pending;
		if (timeoutMs !== null)
			pending.timeout = setTimeout(() => {
				this.pending.delete(id);
				pending.deferred.reject(createAcknowledgementTimeout(name, timeoutMs));
			}, timeoutMs);
		try {
			targetWin.postMessage(serialized, expectedOrigin);
		} catch (error) {
			this.pending.delete(id);
			clearTimeout(pending.timeout);
			pending.deferred.reject(normalizeError(error));
		}
	}

	/**
	 * Adds a trusted origin that can send messages to this messenger.
	 *
	 * @param origin - Origin pattern to trust (string, RegExp, or array)
	 */
	addTrustedOrigin(origin: OriginMatcher): void {
		if (typeof origin === "string") {
			const wildcardPattern = compileWildcardOriginPattern(origin);
			if (wildcardPattern) {
				this.allowedOriginPatterns.push(wildcardPattern);
			} else {
				this.allowedOrigins.add(origin);
			}
		} else if (origin instanceof RegExp) {
			this.allowedOriginPatterns.push(origin);
		} else {
			for (const d of origin) {
				this.addTrustedOrigin(d);
			}
		}
	}

	/**
	 * Stops trusting an exact origin.
	 *
	 * @param origin - Origin string to remove
	 */
	removeTrustedOrigin(origin: string): void {
		this.allowedOrigins.delete(origin);
	}

	private isOriginTrusted(origin: string): boolean {
		// Every opaque document serializes as "null", so no matcher, including
		// '*', can identify one.
		if (isOpaqueOrigin(origin)) return false;
		if (this.allowedOrigins.has(origin)) {
			return true;
		}

		for (const pattern of this.allowedOriginPatterns) {
			if (testRegExpStateless(pattern, origin)) {
				return true;
			}
		}

		return false;
	}

	/**
	 * Sends a message and waits for a response.
	 *
	 * @typeParam T - The data type being sent
	 * @typeParam R - The expected response type
	 * @param targetWin - The target window to send to
	 * @param target - The target origin, as an absolute URL
	 * @param name - The message name/type
	 * @param data - Optional data payload
	 * @param timeout - Timeout in milliseconds (default: 10000); `null` waits
	 * until the response arrives or the request is rejected. A window that
	 * reports itself closed gets at most one second
	 * @param onDeliveryAttempt - Internal notification after encoding, immediately before posting
	 * @returns Promise resolving to the response data
	 * @throws Error if messenger is destroyed, the target is not an absolute
	 * URL, or timeout occurs
	 */
	async send<T = unknown, R = unknown>(
		targetWin: Window,
		target: string,
		name: string,
		data?: T,
		timeout: number | null = 10000,
		onDeliveryAttempt?: () => void,
	): Promise<R> {
		if (this.destroyed) {
			throw new ForgeFrameError("CLOSED", "Messenger has been destroyed");
		}

		const expectedOrigin = resolveTargetOrigin(target, name);
		const id = this.nextRequestId();
		const message = createRequestMessage(id, name, data, {
			uid: this.channelUid,
			domain: this.origin,
		});
		const serialized = serializeMessage(message);
		if (this.destroyed)
			throw new ForgeFrameError("CLOSED", "Messenger destroyed");

		const deferred = createDeferred<R>();
		const pending: PendingRequest = {
			name,
			deferred: deferred as Deferred<unknown>,
			timeoutMs: resolveRequestTimeout(timeout, isWindowClosed(targetWin)),
			timeout: undefined,
			targetWin,
			expectedOrigin,
			serialized,
		};
		onDeliveryAttempt?.();
		this.pending.set(id, pending);
		if (!this.heldResponses) this.dispatchRequest(id, pending);

		return deferred.promise;
	}

	/**
	 * Sends a one-way message without waiting for a response. It goes out at
	 * once and is not repeated, so it can be lost with a kept page.
	 *
	 * @typeParam T - The data type being sent
	 * @param targetWin - The target window to send to
	 * @param target - The target origin, as an absolute URL
	 * @param name - The message name/type
	 * @param data - Optional data payload
	 * @throws Error if messenger is destroyed or the target is not an absolute URL
	 */
	post<T = unknown>(
		targetWin: Window,
		target: string,
		name: string,
		data?: T,
	): void {
		if (this.destroyed) {
			throw new ForgeFrameError("CLOSED", "Messenger has been destroyed");
		}

		const targetOrigin = resolveTargetOrigin(target, name);
		const id = this.nextRequestId();
		const message = createRequestMessage(id, name, data, {
			uid: this.channelUid,
			domain: this.origin,
		});

		targetWin.postMessage(serializeMessage(message), targetOrigin);
	}

	/**
	 * Registers a handler for incoming messages of a specific type.
	 *
	 * @typeParam T - The expected data type of incoming messages
	 * @typeParam R - The return type of the handler
	 * @param name - The message name/type to handle
	 * @param handler - The handler function
	 */
	on<T = unknown, R = unknown>(
		name: string,
		handler: MessageHandler<T, R>,
	): void {
		this.handlers.set(name, handler as MessageHandler);
	}

	/**
	 * Admission ordering prevents parsing or dispatching traffic from untrusted
	 * origins. Every instance on a page sees every message, so another channel's
	 * traffic is dropped before parsing where its text already rules it out.
	 */
	private readTrustedMessage(
		event: MessageEvent,
	): { message: Message; sourceWin: Window } | null {
		if (event.source === this.win) return null;
		if (!this.isOriginTrusted(event.origin)) return null;
		const message = deserializeMessage(event.data, this.encodedUid);
		if (!message || message.source.uid !== this.channelUid) return null;
		const sourceWin = event.source;
		if (
			!sourceWin ||
			typeof (sourceWin as { postMessage?: unknown }).postMessage !== "function"
		)
			return null;
		return { message, sourceWin: sourceWin as Window };
	}

	/** Routes an admitted message to one request/response responsibility. */
	private async handleMessage(
		message: Message,
		sourceWin: Window,
		origin: string,
	): Promise<void> {
		if (message.type === MESSAGE_TYPE.RESPONSE) {
			this.settlePendingResponse(message, sourceWin, origin);
			return;
		}
		await this.handleRequest(message, sourceWin, origin);
	}

	/** Settles a correlated request only after window and origin verification. */
	private settlePendingResponse(
		message: Message,
		sourceWin: Window,
		origin: string,
	): void {
		const pending = this.pending.get(message.id);
		if (!pending || !isPendingResponseSourceMatch(pending, sourceWin, origin))
			return;
		this.pending.delete(message.id);
		clearTimeout(pending.timeout);
		if (message.error !== undefined)
			pending.deferred.reject(errorFromWire(message.error));
		else pending.deferred.resolve(message.data);
	}

	private async handleRequest(
		message: Message,
		sourceWin: Window,
		origin: string,
	): Promise<void> {
		if (message.name === MESSAGE_NAME.RESTORED) {
			// Its number is higher than those of the unanswered requests that follow
			// it, so it takes no part in the numbering. It needs no answer either.
			await this.handlers.get(message.name)?.(message.data, {
				uid: this.channelUid,
				domain: origin,
				window: sourceWin,
			});
			return;
		}
		const admission = this.received.admit(sourceWin, message.id);
		if (admission === "running") return;
		if (typeof admission === "object") {
			this.postResponse(sourceWin, origin, admission.answer);
			return;
		}
		const handler = this.handlers.get(message.name);
		let responseData: unknown;
		let responseError: WireError | undefined;
		try {
			// Reading the props again is safe, and a waiting page needs them to start.
			if (admission === "forgotten" && message.name !== MESSAGE_NAME.BOOTSTRAP)
				throw lostAnswer();
			// A peer on another version fails fast instead of at its timeout.
			if (!handler) throw unsupportedRequest(message.name);
			responseData = await handler(message.data, {
				uid: this.channelUid,
				domain: origin,
				window: sourceWin,
			});
		} catch (error) {
			responseError = toWireError(error);
		}
		const serialized = this.serializeResponse(
			message,
			responseData,
			responseError,
		);
		this.received.settle(sourceWin, message.id, serialized);
		this.postResponse(sourceWin, origin, serialized);
	}

	/** An invalid handler result still produces the existing serializable error response. */
	private serializeResponse(
		message: Message,
		data: unknown,
		error?: WireError,
	): string {
		const source = { uid: this.channelUid, domain: this.origin };
		try {
			return serializeMessage(
				createResponseMessage(message.id, data, source, error),
			);
		} catch (serializeError) {
			const cause = normalizeError(serializeError);
			return serializeMessage(
				createResponseMessage(
					message.id,
					undefined,
					source,
					toWireError(
						new ForgeFrameError(
							"VALIDATION",
							`Could not serialize response for "${message.name}": ${cause.message}`,
						),
					),
				),
			);
		}
	}

	private postResponse(
		sourceWin: Window,
		origin: string,
		serialized: string,
	): void {
		if (this.heldResponses) {
			this.heldResponses.push({ targetWin: sourceWin, origin, serialized });
			return;
		}
		try {
			sourceWin.postMessage(serialized, origin);
		} catch {
			/* Window might be closed. */
		}
	}

	/**
	 * Rejects pending requests of one message type sent to a window whose
	 * document can no longer answer them, such as after the host reconnects.
	 *
	 * @param name - The message name/type of the requests to reject
	 * @param targetWin - The window the requests were sent to
	 * @param error - The rejection reason
	 */
	rejectPending(name: string, targetWin: Window, error: Error): void {
		for (const pending of this.takePending(name, targetWin))
			pending.deferred.reject(error);
	}

	/**
	 * Resolves pending requests of one message type, to any window, once a new
	 * document already has what they carried, such as props updates the
	 * reconnected host reads in its bootstrap snapshot. That document can be in
	 * another window than the requests went to, after an iframe was moved.
	 *
	 * @param name - The message name/type of the requests to resolve
	 * @param value - The response the requests resolve with
	 */
	resolvePending(name: string, value: unknown): void {
		for (const pending of this.takePending(name))
			pending.deferred.resolve(value);
	}

	/** Removes and returns one message type's pending requests, to one window if given. */
	private takePending(name: string, targetWin?: Window): PendingRequest[] {
		const taken: PendingRequest[] = [];
		for (const [id, pending] of this.pending) {
			if (pending.name !== name) continue;
			if (targetWin && pending.targetWin !== targetWin) continue;
			this.pending.delete(id);
			clearTimeout(pending.timeout);
			taken.push(pending);
		}
		return taken;
	}

	/**
	 * Cleans up the messenger and releases resources.
	 *
	 * @remarks
	 * Removes the message listener, rejects all pending requests,
	 * and clears all handlers.
	 */
	destroy(): void {
		if (this.destroyed) return;
		this.destroyed = true;

		if (this.listener) {
			this.win.removeEventListener("message", this.listener);
			this.listener = null;
		}
		this.stopWatchingPageCache?.();

		for (const pending of this.pending.values()) {
			clearTimeout(pending.timeout);
			pending.deferred.reject(
				new ForgeFrameError("CLOSED", "Messenger destroyed"),
			);
		}
		this.pending.clear();
		this.handlers.clear();
	}
}

/** The reply to a repeated request whose answer this window no longer has. */
function lostAnswer(): ForgeFrameError {
	return new ForgeFrameError(
		"CLOSED",
		"The answer was lost while the browser kept the page; the request may have run",
	);
}

/** The reply to a request this window has no handler for, worded for its sender. */
function unsupportedRequest(name: string): ForgeFrameError {
	return new ForgeFrameError(
		"VERSION_MISMATCH",
		`The other window runs ForgeFrame ${VERSION}, which does not support the "${name}" request. Upgrade ForgeFrame there to use it.`,
	);
}
