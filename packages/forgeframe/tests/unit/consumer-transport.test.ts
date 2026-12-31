/**
 * Unit tests for `@/core/consumer/transport`.
 *
 * Covers consumer-side trust rotation, host-domain selection, function-bridge
 * cleanup across failed updates, wait-for-host races, and the bootstrap/INIT
 * handshake.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import type { MessageHandler } from "@/communication/messenger";
import { CONTEXT, MESSAGE_NAME, VERSION } from "@/constants";
import type { ConsumerTransportHandlers } from "@/core/consumer/transport";
import { ConsumerTransport } from "@/core/consumer/transport";
import type { NormalizedOptions } from "@/core/consumer/types";
import { prop } from "@/props/prop";
import type { Dimensions, PeerInfo } from "@/types";
import { createDeferred } from "@/utils/promise";
import {
	callConsumerCallback,
	HOST_ORIGIN,
	hostSource,
	sentCallbackId,
} from "../consumer-bridge";
import { forgeFrameError } from "../forgeframe-error";
import { createFrameWindow } from "../frame-window";
import {
	createRecordingWindow,
	dispatchRequest,
	waitForReply,
} from "../posted-messages";
import { requireValue } from "../require-value";

type TestProps = {
	onReady?: () => void;
	payload?: Record<string, unknown>;
};

const createdTransports: Array<
	ConsumerTransport<TestProps, { ready: boolean }>
> = [];

function createOptions(
	overrides: Partial<NormalizedOptions<TestProps>> = {},
): NormalizedOptions<TestProps> {
	return {
		tag: "consumer-transport-component",
		url: "https://host.example.com/widget",
		props: {
			onReady: { schema: prop.function.unchecked().optional() },
			payload: { schema: prop.any<Record<string, unknown>>().optional() },
		},
		context: CONTEXT.IFRAME,
		dimensions: { width: 320, height: 240 },
		initTimeout: 50,
		fadeDuration: 0,
		...overrides,
	};
}

function createTransport({
	options = createOptions(),
}: {
	options?: NormalizedOptions<TestProps>;
} = {}) {
	const transport = new ConsumerTransport<TestProps, { ready: boolean }>(
		"consumer-transport-uid",
		options,
		(url) => new URL(url, window.location.origin).origin,
	);
	createdTransports.push(transport);
	return transport;
}

/**
 * Sets up the transport's message handlers and returns them by message name,
 * as registered with the messenger, which calls them for a verified sender.
 */
function setupHandlers(
	transport: ConsumerTransport<TestProps, { ready: boolean }>,
	handlers: ConsumerTransportHandlers<{ ready: boolean }>,
): Map<string, MessageHandler> {
	const on = vi.spyOn(transport.messenger, "on");
	transport.setupMessageHandlers(handlers);
	return new Map(on.mock.calls);
}

/** A replace batch that cannot admit a new callback means the recovery pool is full. */
function expectRecoveryPoolFull(
	transport: ConsumerTransport<TestProps, { ready: boolean }>,
): void {
	transport.bridge.startBatch();
	expect(() => transport.bridge.serialize(() => "probe")).toThrow(
		forgeFrameError("CAPACITY", "recovery pool is full"),
	);
	transport.bridge.abortBatch();
}

function createHandlers() {
	return {
		onBootstrap: vi.fn(async () => ({ props: {} })),
		onReconnect: vi.fn(),
		onOutdatedProps: vi.fn(),
		onClose: vi.fn(async () => {}),
		onResize: vi.fn(async (_dimensions: Dimensions) => {}),
		onFocus: vi.fn(async () => {}),
		onShow: vi.fn(async () => {}),
		onHide: vi.fn(async () => {}),
		onError: vi.fn((_error: Error) => {}),
		onExport: vi.fn((_exports: unknown) => {}),
		onGetPeers: vi.fn(async (_request): Promise<PeerInfo[]> => []),
	} satisfies ConsumerTransportHandlers<{ ready: boolean }>;
}

afterEach(() => {
	while (createdTransports.length > 0) {
		requireValue(createdTransports.pop()).destroy();
	}
	vi.useRealTimers();
	document.body.replaceChildren();
});

describe("ConsumerTransport", () => {
	it("withholds bootstrap from other windows and origins, including the consumer's own origin", async () => {
		const transport = createTransport();
		const hostWindow = createFrameWindow();
		transport.attachHostWindow(hostWindow, HOST_ORIGIN);
		const onBootstrap = vi.fn(async () => ({ props: { secret: "private" } }));
		const handler = setupHandlers(transport, {
			...createHandlers(),
			onBootstrap,
		}).get(MESSAGE_NAME.BOOTSTRAP);
		if (!handler) throw new Error("Missing bootstrap handler");
		const request = { sessionId: "session" };
		await expect(
			(async () =>
				handler(request, {
					uid: "consumer-transport-uid",
					domain: window.location.origin,
					window: hostWindow,
				}))(),
		).rejects.toThrow(forgeFrameError("ORIGIN_REJECTED"));
		await expect(
			(async () =>
				handler(request, {
					uid: "consumer-transport-uid",
					domain: "https://host.example.com",
					window,
				}))(),
		).rejects.toThrow(forgeFrameError("ORIGIN_REJECTED"));
		expect(onBootstrap).not.toHaveBeenCalled();
		expect(await handler(request, hostSource(hostWindow))).toEqual({
			props: { secret: "private" },
			version: VERSION,
			features: [],
		});
	});

	it("follows only its own iframe into a new window, never the window a message came from", async () => {
		const transport = createTransport();
		const opened = createFrameWindow();
		const moved = createFrameWindow();
		const stranger = createFrameWindow();
		let frameWindow: Window | null = opened;
		transport.attachHostWindow(opened, HOST_ORIGIN, () => frameWindow);
		const bootstrap = requireValue(
			setupHandlers(transport, createHandlers()).get(MESSAGE_NAME.BOOTSTRAP),
		);
		await bootstrap({ sessionId: "first" }, hostSource(opened));
		expect(transport.activeHostOrigin).toBe(HOST_ORIGIN);

		// Not moved: another window at the host's origin is refused.
		await expect(
			(async () =>
				bootstrap({ sessionId: "stranger" }, hostSource(stranger)))(),
		).rejects.toThrow(forgeFrameError("ORIGIN_REJECTED"));
		expect(transport.hostWindow).toBe(opened);

		// Detached: there is no window to follow, and none to deliver to.
		frameWindow = null;
		await expect(
			(async () =>
				bootstrap({ sessionId: "stranger" }, hostSource(stranger)))(),
		).rejects.toThrow(forgeFrameError("ORIGIN_REJECTED"));
		expect(transport.hostWindow).toBe(opened);

		// Moved: only the iframe's current window is admitted, at the host origin.
		frameWindow = moved;
		await expect(
			(async () =>
				bootstrap({ sessionId: "stranger" }, hostSource(stranger)))(),
		).rejects.toThrow(forgeFrameError("ORIGIN_REJECTED"));
		expect(transport.hostWindow).toBe(moved);
		expect(transport.activeHostOrigin).toBeNull();
		await expect(
			(async () =>
				bootstrap(
					{ sessionId: "second" },
					{ ...hostSource(moved), domain: "https://attacker.example.com" },
				))(),
		).rejects.toThrow(forgeFrameError("ORIGIN_REJECTED"));
		await expect(
			(async () => bootstrap({ sessionId: "stale" }, hostSource(opened)))(),
		).rejects.toThrow(forgeFrameError("ORIGIN_REJECTED"));
		expect(await bootstrap({ sessionId: "second" }, hostSource(moved))).toEqual(
			{ props: {}, version: VERSION, features: [] },
		);
		expect(transport.activeHostOrigin).toBe(HOST_ORIGIN);
	});

	it("releases a full recovery pool only for a verified new bootstrap session", async () => {
		const transport = createTransport();
		const hostWindow = createFrameWindow();
		transport.attachHostWindow(hostWindow, HOST_ORIGIN);
		let rejectBootstrap = false;
		const onBootstrap = async (
			_source: unknown,
			resetLocalReferences: boolean,
		) => {
			if (rejectBootstrap) throw new Error("bootstrap normalization failed");
			return {
				props: transport.serializePropsForHost(
					{
						payload: Object.fromEntries(
							Array.from({ length: 500 }, (_, index) => [
								`c${index}`,
								() => index,
							]),
						),
					},
					{ resetLocalReferences },
				),
			};
		};
		const bootstrap = setupHandlers(transport, {
			...createHandlers(),
			onBootstrap,
		}).get(MESSAGE_NAME.BOOTSTRAP);
		if (!bootstrap) throw new Error("Missing bootstrap handler");
		const source = hostSource(hostWindow);
		await bootstrap({ sessionId: "first" }, source);
		transport.bridge.startBatch();
		const retained = Array.from({ length: 500 }, (_, index) =>
			transport.bridge.serialize(() => index),
		);
		transport.bridge.finishBatch(true);
		expectRecoveryPoolFull(transport);
		await expect(
			(async () =>
				bootstrap({ sessionId: "spoofed" }, { ...source, window }))(),
		).rejects.toThrow(forgeFrameError("ORIGIN_REJECTED"));
		expectRecoveryPoolFull(transport);
		rejectBootstrap = true;
		await expect(bootstrap({ sessionId: "second" }, source)).rejects.toThrow(
			"bootstrap normalization failed",
		);
		expectRecoveryPoolFull(transport);
		await expect(
			callConsumerCallback(transport, requireValue(retained[0]).id, source),
		).resolves.toBe(0);
		rejectBootstrap = false;
		await bootstrap({ sessionId: "second" }, source);
		await expect(
			callConsumerCallback(transport, requireValue(retained[0]).id, source),
		).rejects.toThrow(forgeFrameError("CLOSED", "not found"));
		transport.bridge.startBatch();
		expect(() => transport.bridge.serialize(() => "admitted")).not.toThrow();
		transport.bridge.abortBatch();
	});

	it.each([
		["no data", undefined],
		["null", null],
		["no session ID", {}],
		["a non-string session ID", { sessionId: 1 }],
		["an empty session ID", { sessionId: "" }],
	])(
		"rejects a bootstrap request with %s from the verified host",
		async (_label, request) => {
			const transport = createTransport();
			const hostWindow = createFrameWindow();
			transport.attachHostWindow(hostWindow, HOST_ORIGIN);
			const onBootstrap = vi.fn(async () => ({ props: {} }));
			const bootstrap = requireValue(
				setupHandlers(transport, { ...createHandlers(), onBootstrap }).get(
					MESSAGE_NAME.BOOTSTRAP,
				),
			);

			await expect(
				Promise.resolve().then(() =>
					bootstrap(request, hostSource(hostWindow)),
				),
			).rejects.toThrow(
				forgeFrameError("VALIDATION", "Invalid host bootstrap request"),
			);
			expect(onBootstrap).not.toHaveBeenCalled();
		},
	);

	it("keeps the host's release for its session only", async () => {
		const transport = createTransport();
		const hostWindow = createFrameWindow();
		transport.attachHostWindow(hostWindow, HOST_ORIGIN);
		const bootstrap = requireValue(
			setupHandlers(transport, createHandlers()).get(MESSAGE_NAME.BOOTSTRAP),
		);
		const source = hostSource(hostWindow);
		const response = await bootstrap(
			{
				sessionId: "first",
				version: "3.4.0",
				features: ["streams"],
				unknownField: true,
			},
			source,
		);
		expect(response).toMatchObject({ version: VERSION, features: [] });
		expect(transport.hostRelease.version).toBe("3.4.0");
		expect(transport.hostRelease.supports("streams")).toBe(true);

		await bootstrap({ sessionId: "second", version: "3.0.0" }, source);
		expect(transport.hostRelease.version).toBe("3.0.0");
		expect(transport.hostRelease.supports("streams")).toBe(false);

		transport.resetHostWindow();
		expect(transport.hostRelease.version).toBeUndefined();
	});

	it("requires INIT to match the latest verified bootstrap session", async () => {
		const transport = createTransport();
		const hostWindow = createFrameWindow();
		transport.attachHostWindow(hostWindow, HOST_ORIGIN);
		const handlers = setupHandlers(transport, {
			...createHandlers(),
			onBootstrap: async () => ({ props: {} }),
		});
		const source = hostSource(hostWindow);
		const init = handlers.get(MESSAGE_NAME.INIT);
		const bootstrap = handlers.get(MESSAGE_NAME.BOOTSTRAP);
		if (!init || !bootstrap) throw new Error("Missing handshake handlers");
		await expect((async () => init({}, source))()).rejects.toThrow(
			forgeFrameError("CLOSED"),
		);
		await bootstrap({ sessionId: "first" }, source);
		await bootstrap({ sessionId: "second" }, source);
		await expect(
			(async () => init({ sessionId: "first" }, source))(),
		).rejects.toThrow(forgeFrameError("CLOSED"));
		expect(transport.hostInitialized).toBe(false);
		expect(await init({ sessionId: "second" }, source)).toEqual({
			success: true,
		});
		expect(transport.hostInitialized).toBe(true);
	});

	describe("a widget page at another allowed origin", () => {
		const SECOND_ORIGIN = "https://second.example.com";

		/** A first page is connected, and a second one waits for its props. */
		async function startSecondPage() {
			const options = createOptions({
				hostOrigins: [HOST_ORIGIN, SECOND_ORIGIN],
			});
			const transport = createTransport({ options });
			const hostWindow = createRecordingWindow();
			transport.attachHostWindow(hostWindow, HOST_ORIGIN);
			const snapshot = createDeferred<{ props: Record<string, never> }>();
			const onBootstrap = vi
				.fn(() => snapshot.promise)
				.mockResolvedValueOnce({ props: {} });
			const handlers = setupHandlers(transport, {
				...createHandlers(),
				onBootstrap,
			});
			const handler = (name: string) => requireValue(handlers.get(name));
			const bootstrap = handler(MESSAGE_NAME.BOOTSTRAP);
			const first = hostSource(hostWindow);
			const second = { ...first, domain: SECOND_ORIGIN };
			await bootstrap({ sessionId: "first" }, first);
			const answer = Promise.resolve(
				bootstrap({ sessionId: "second" }, second),
			);
			return {
				transport,
				hostWindow,
				handler,
				first,
				answer,
				finish: () => snapshot.resolve({ props: {} }),
				/** The origin that an update goes to now. */
				updateTarget: () => {
					void transport
						.sendPropsUpdateToHost({}, options.props)
						.catch(() => {});
					return vi.mocked(hostWindow.postMessage).mock.lastCall?.[1];
				},
			};
		}

		it("gets an update that is sent before the answer to its request", async () => {
			const { updateTarget, finish, answer } = await startSecondPage();
			expect(updateTarget()).toBe(SECOND_ORIGIN);
			finish();
			await answer;
			expect(updateTarget()).toBe(SECOND_ORIGIN);
		});

		it("does not become current when Back shows the first page before the answer", async () => {
			const page = await startSecondPage();
			await page.handler(MESSAGE_NAME.RESTORED)(
				{ sessionId: "first" },
				page.first,
			);
			page.finish();

			// Its answer is kept for Forward, but it is not the current page.
			await expect(page.answer).resolves.toMatchObject({ props: {} });
			expect(page.updateTarget()).toBe(HOST_ORIGIN);
			// The first page is still the current one, so its INIT is accepted.
			expect(
				await page.handler(MESSAGE_NAME.INIT)(
					{ sessionId: "first" },
					page.first,
				),
			).toEqual({ success: true });
		});
	});

	it("should track the trusted static URL origin only without hostOrigins, across teardown", () => {
		expect(
			createTransport({
				options: createOptions({ hostOrigins: "https://host.example.com" }),
			}).staticUrlTrustedOrigin,
		).toBeNull();

		const transport = createTransport();
		expect(transport.staticUrlTrustedOrigin).toBe("https://host.example.com");
		transport.resetHostWindow();
		const removeSpy = vi.spyOn(transport.messenger, "removeTrustedOrigin");
		transport.syncTrustedOriginForUrl("https://moved.example.com/widget");
		expect(removeSpy).toHaveBeenCalledWith("https://host.example.com");
		expect(transport.staticUrlTrustedOrigin).toBe("https://moved.example.com");
	});

	it.each([
		["match a RegExp", /^https:\/\/.*\.trusted\.example\.com$/],
		[
			"are in a mixed list",
			["https://exact.example.com", /^https:\/\/.*\.trusted\.example\.com$/],
		],
	])(
		"receives messages only from origins that %s in hostOrigins",
		async (_label, hostOrigins) => {
			const transport = createTransport({
				options: createOptions({ hostOrigins }),
			});
			const received: string[] = [];
			transport.messenger.on("probe", (_data, source) => {
				received.push(source.domain);
			});
			transport.messenger.listen();
			const send = (origin: string) => {
				const sender = createRecordingWindow();
				dispatchRequest("probe", sender, {
					origin,
					claimedUid: "consumer-transport-uid",
				});
				return sender;
			};

			send("https://untrusted.example.net");
			send("https://exact.example.com");
			await waitForReply(send("https://api.trusted.example.com"));

			expect(received).toEqual([
				...(Array.isArray(hostOrigins) ? ["https://exact.example.com"] : []),
				"https://api.trusted.example.com",
			]);
		},
	);

	it("should rely exclusively on an explicit hostOrigins policy when configured", () => {
		const transport = createTransport({
			options: createOptions({
				hostOrigins: ["https://explicit.example.com"],
			}),
		});
		const removeSpy = vi.spyOn(transport.messenger, "removeTrustedOrigin");
		const addSpy = vi.spyOn(transport.messenger, "addTrustedOrigin");

		transport.syncTrustedOriginForUrl(
			"https://dynamic-next.example.com/widget",
		);

		expect(removeSpy).not.toHaveBeenCalled();
		expect(addSpy).not.toHaveBeenCalled();
	});

	it("should retain both callback snapshots after a props delivery attempt fails", async () => {
		const transport = createTransport();
		transport.attachHostWindow(window, HOST_ORIGIN);

		const sendSpy = vi.spyOn(transport.messenger, "send");
		sendSpy.mockResolvedValueOnce(undefined);
		const source = hostSource(window);

		await transport.sendPropsUpdateToHost(
			{ onReady: () => "first" },
			createOptions().props,
		);

		sendSpy.mockImplementationOnce(async (...args) => {
			args[5]?.();
			throw new Error("props sync failed");
		});

		await expect(
			transport.sendPropsUpdateToHost(
				{ onReady: () => "second" },
				createOptions().props,
			),
		).rejects.toThrow("props sync failed");

		await expect(
			callConsumerCallback(
				transport,
				sentCallbackId(sendSpy, 0, "onReady"),
				source,
			),
		).resolves.toBe("first");
		await expect(
			callConsumerCallback(
				transport,
				sentCallbackId(sendSpy, 1, "onReady"),
				source,
			),
		).resolves.toBe("second");
	});

	it("releases only the new callback snapshot when a props send fails before delivery", async () => {
		const transport = createTransport();
		transport.attachHostWindow(window, HOST_ORIGIN);
		const sendSpy = vi.spyOn(transport.messenger, "send");
		sendSpy.mockResolvedValueOnce(undefined);
		const source = hostSource(window);
		await transport.sendPropsUpdateToHost(
			{ onReady: () => "first" },
			createOptions().props,
		);
		// The send fails without reporting a delivery attempt.
		sendSpy.mockRejectedValueOnce(new Error("postMessage blocked"));

		await expect(
			transport.sendPropsUpdateToHost(
				{ onReady: () => "second" },
				createOptions().props,
			),
		).rejects.toThrow("postMessage blocked");

		await expect(
			Promise.resolve().then(() =>
				callConsumerCallback(
					transport,
					sentCallbackId(sendSpy, 1, "onReady"),
					source,
				),
			),
		).rejects.toThrow(forgeFrameError("CLOSED", "not found"));
		await expect(
			callConsumerCallback(
				transport,
				sentCallbackId(sendSpy, 0, "onReady"),
				source,
			),
		).resolves.toBe("first");
	});

	it("sends nothing when the host window has closed", async () => {
		const transport = createTransport();
		const closedHost = createFrameWindow({ closed: true });
		transport.attachHostWindow(closedHost, HOST_ORIGIN);
		const sendSpy = vi.spyOn(transport.messenger, "send");

		await expect(
			transport.sendPropsUpdateToHost(
				{ onReady: () => "unsent" },
				createOptions().props,
			),
		).resolves.toBeUndefined();
		expect(sendSpy).not.toHaveBeenCalled();
	});

	it("should keep existing callback references when serialization fails mid-batch", async () => {
		const transport = createTransport();
		transport.attachHostWindow(window, HOST_ORIGIN);
		const source = hostSource(window);
		const circular: unknown[] = [];
		circular.push(circular);
		const serializeSpy = vi.spyOn(transport.bridge, "serialize");

		const serialized = transport.serializePropsForHost({
			onReady: () => "retained",
		}) as { onReady: { id: string } };

		expect(() =>
			transport.serializePropsForHost({
				onReady: () => {},
				payload: { circular },
			}),
		).toThrow(
			forgeFrameError(
				"VALIDATION",
				"Circular reference detected at payload.circular.0 - arrays cannot contain circular references",
			),
		);

		const rolledBack = requireValue(serializeSpy.mock.results[1]).value as {
			id: string;
		};
		await expect(
			callConsumerCallback(transport, serialized.onReady.id, source),
		).resolves.toBe("retained");
		await expect(
			callConsumerCallback(transport, rolledBack.id, source),
		).rejects.toThrow(forgeFrameError("CLOSED", "not found"));
	});

	it("should not clear a newer init promise when an older waitForHost call times out", async () => {
		vi.useFakeTimers();

		const transport = createTransport();
		const onError = vi.fn();
		const waiting = transport.waitForHost(
			25,
			"consumer-transport-component",
			onError,
		);
		const replacement = createDeferred<void>();
		const rejection = expect(waiting).rejects.toThrow(
			forgeFrameError(
				"INIT_TIMEOUT",
				'Host component "consumer-transport-component" (uid: consumer-transport-uid) did not initialize within 25ms.',
			),
		);

		transport.initPromise = replacement;
		await vi.advanceTimersByTimeAsync(25);

		await rejection;
		expect(onError).toHaveBeenCalledWith(expect.any(Error));
		expect(transport.initPromise).toBe(replacement);
	});

	it("reports a host's initialization failure only in the handshake that received it, and otherwise hints at a version mismatch", async () => {
		vi.useFakeTimers();
		const transport = createTransport();
		const hostWindow = createFrameWindow();
		transport.attachHostWindow(hostWindow, HOST_ORIGIN);
		const handlers = createHandlers();
		const reportError = requireValue(
			setupHandlers(transport, handlers).get(MESSAGE_NAME.ERROR),
		);
		const first = transport.waitForHost(
			25,
			"consumer-transport-component",
			vi.fn(),
		);
		await reportError(
			{
				message: "Host initialization failed: bad props",
				initFailed: true,
				code: "VALIDATION",
			},
			hostSource(hostWindow),
		);
		// A pending handshake keeps the reason for its timeout.
		expect(handlers.onError).not.toHaveBeenCalled();
		const firstRejection = expect(first).rejects.toMatchObject({
			name: "ForgeFrameError",
			code: "INIT_TIMEOUT",
			message: expect.stringMatching(
				/within 25ms\. Host initialization failed: bad props$/,
			),
			cause: forgeFrameError(
				"VALIDATION",
				"Host initialization failed: bad props",
			),
		});
		await vi.advanceTimersByTimeAsync(25);
		await firstRejection;

		const second = transport.waitForHost(
			25,
			"consumer-transport-component",
			vi.fn(),
		);
		// A 1.x host refuses a v2 payload without replying, so only the timeout can say why.
		const secondRejection = second.catch((caught: unknown) => caught);
		await vi.advanceTimersByTimeAsync(25);
		const secondError = await secondRejection;
		expect(secondError).toEqual(
			forgeFrameError(
				"INIT_TIMEOUT",
				/^Host component "consumer-transport-component" \(uid: consumer-transport-uid\) did not initialize within 25ms\. Check that the host page loads correctly and calls the initialization code, and that consumer and host run the same ForgeFrame major version\.$/,
			),
		);
		// Without a host failure there is no cause, not an own `cause: undefined`.
		expect(Object.hasOwn(secondError as Error, "cause")).toBe(false);
	});

	it("should rebind cached host export callbacks to the verified origin after a redirect", async () => {
		const configuredOrigin = "https://host.example.com";
		const redirectedOrigin = "https://redirected-host.example.com";
		const transport = createTransport({
			options: createOptions({
				hostOrigins: [configuredOrigin, redirectedOrigin],
			}),
		});
		const handlers = createHandlers();
		const hostWindow = createFrameWindow();
		const sendSpy = vi
			.spyOn(transport.messenger, "send")
			.mockResolvedValue("callback-result");

		transport.attachHostWindow(hostWindow, HOST_ORIGIN);
		transport.openedHostOrigin = configuredOrigin;
		const exportHandler = setupHandlers(transport, handlers).get(
			MESSAGE_NAME.EXPORT,
		);
		const exportedFunction = {
			__forgeframe_wire_type__: "function",
			id: "shared-host-ping",
			name: "ping",
		};

		await exportHandler?.(
			{ ping: exportedFunction },
			{
				uid: "consumer-transport-uid",
				domain: configuredOrigin,
				window: hostWindow,
			},
		);

		const initialExport = handlers.onExport.mock.calls[0]?.[0] as {
			ping: () => Promise<unknown>;
		};
		await expect(initialExport.ping()).resolves.toBe("callback-result");

		await exportHandler?.(
			{ ping: exportedFunction },
			{
				uid: "consumer-transport-uid",
				domain: redirectedOrigin,
				window: hostWindow,
			},
		);

		const redirectedExport = handlers.onExport.mock.calls[1]?.[0] as {
			ping: () => Promise<unknown>;
		};
		await expect(redirectedExport.ping()).resolves.toBe("callback-result");
		expect(sendSpy).toHaveBeenLastCalledWith(
			hostWindow,
			redirectedOrigin,
			MESSAGE_NAME.CALL,
			{ id: "shared-host-ping", args: [] },
			null,
			expect.any(Function),
		);
	});

	it("rejects peer exports JSON cannot encode with a VALIDATION error", async () => {
		const transport = createTransport();
		const hostWindow = createFrameWindow();
		transport.attachHostWindow(hostWindow, HOST_ORIGIN);
		const handlers = createHandlers();
		// A schema transform can leave a BigInt in a peer's validated exports.
		handlers.onGetPeers.mockResolvedValue([
			{ uid: "peer-uid", tag: "peer", exports: { total: 1n } },
		]);
		const getPeers = requireValue(
			setupHandlers(transport, handlers).get(MESSAGE_NAME.GET_PEERS),
		);

		await expect(
			getPeers(undefined, hostSource(hostWindow)),
		).rejects.toMatchObject({
			name: "ForgeFrameError",
			code: "VALIDATION",
			message: expect.stringContaining(
				"Cannot send a value at 0.exports.total: BigInt",
			),
			cause: expect.any(TypeError),
		});
	});
});
