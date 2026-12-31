/**
 * Unit tests for `@/communication/messenger`.
 *
 * Covers request/response flows, timeout and teardown behavior, message filtering, and trusted-domain enforcement semantics.
 */
import { runInNewContext } from "node:vm";
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	onTestFinished,
	vi,
} from "vitest";
import { FunctionBridge } from "@/communication/bridge";
import { Messenger } from "@/communication/messenger";
import {
	createRequestMessage,
	createResponseMessage,
	deserializeMessage,
	serializeMessage,
} from "@/communication/protocol";
import type { WireError } from "@/communication/wire-error";
import { MESSAGE_NAME, MESSAGE_TYPE } from "@/constants";
import { ForgeFrameError } from "@/errors";
import { forgeFrameError } from "../forgeframe-error";
import { createFrameWindow } from "../frame-window";
import { requireValue } from "../require-value";

type SourceWindow = Window & { postMessage: ReturnType<typeof vi.fn> };

describe("Messenger", () => {
	let messenger: Messenger;
	let mockWindow: Window;
	let messageListeners: Set<(event: MessageEvent) => void>;

	beforeEach(() => {
		messageListeners = new Set();

		mockWindow = Object.assign(createFrameWindow(), {
			addEventListener: vi.fn(
				(event: string, listener: (event: MessageEvent) => void) => {
					if (event === "message") {
						messageListeners.add(listener);
					}
				},
			),
			removeEventListener: vi.fn(
				(event: string, listener: (event: MessageEvent) => void) => {
					if (event === "message") {
						messageListeners.delete(listener);
					}
				},
			),
			postMessage: vi.fn(),
		});

		messenger = new Messenger("test-uid", mockWindow, "https://consumer.com", [
			"https://host.com",
			"https://target.com",
			"https://sender.com",
			"https://example.com",
		]);
	});

	afterEach(() => {
		vi.useRealTimers();
		messenger.destroy();
	});

	/**
	 * A window that can receive replies, as every real message source can.
	 * The messenger drops sources without `postMessage` before any other
	 * check, so a negative test with such a source would pass vacuously.
	 * Admission and handler calls are synchronous, as is the reply to a
	 * request without a handler; a handler's reply posts after a microtask,
	 * so assert it with `vi.waitFor`.
	 */
	function createSourceWindow(): SourceWindow {
		return Object.assign(createFrameWindow(), { postMessage: vi.fn() });
	}

	function dispatchMessage(
		data: unknown,
		source: Window | null,
		origin = "https://host.com",
	) {
		const event = new MessageEvent("message", {
			data,
			source,
			origin,
		});

		for (const listener of messageListeners) {
			listener(event);
		}
	}

	/** Encodes a request; a test sets only the fields it depends on. */
	function encodeRequest(
		name: string,
		{
			data = {} as unknown,
			uid = "test-uid",
			domain = "https://host.com",
			id = "req-1",
		} = {},
	): string {
		return serializeMessage(
			createRequestMessage(id, name, data, { uid, domain }),
		);
	}

	/** Decodes a message the messenger posted to `win`, the first by default. */
	function readPosted(win: SourceWindow, call = 0) {
		return requireValue(
			deserializeMessage(win.postMessage.mock.calls[call]?.[0]),
		);
	}

	/** Answers the request posted to `target`, from that window unless overridden. */
	function respondTo(
		target: SourceWindow,
		data: unknown,
		{
			origin = "https://target.com",
			source = target,
			error,
		}: { origin?: string; source?: Window; error?: unknown } = {},
	): void {
		const response = createResponseMessage(
			readPosted(target).id,
			data,
			{ uid: "test-uid", domain: origin },
			error as WireError,
		);
		dispatchMessage(serializeMessage(response), source, origin);
	}

	describe("constructor", () => {
		it("does not trust other opaque documents when its own origin is opaque", () => {
			const opaque = new Messenger("opaque-uid", mockWindow, "null");
			const handler = vi.fn(() => ({ ok: true }));
			opaque.on("probe", handler);
			try {
				dispatchMessage(
					encodeRequest("probe", { uid: "opaque-uid" }),
					createSourceWindow(),
					"null",
				);
				expect(handler).not.toHaveBeenCalled();

				// An origin it is told to trust still reaches the handler.
				opaque.addTrustedOrigin("https://host.com");
				dispatchMessage(
					encodeRequest("probe", { uid: "opaque-uid" }),
					createSourceWindow(),
				);
				expect(handler).toHaveBeenCalledOnce();
			} finally {
				opaque.destroy();
			}
		});

		it.each([
			["'*'", "*"],
			["a match-all RegExp", /.*/],
		] as const)(
			"never trusts an opaque origin, even through %s",
			async (_label, trusted) => {
				const open = new Messenger(
					"open-uid",
					mockWindow,
					"https://consumer.com",
					trusted,
				);
				const handler = vi.fn(() => ({ ok: true }));
				open.on("probe", handler);
				try {
					dispatchMessage(
						encodeRequest("probe", { uid: "open-uid" }),
						createSourceWindow(),
						"null",
					);
					expect(handler).not.toHaveBeenCalled();
				} finally {
					open.destroy();
				}
			},
		);

		it("defers its listener until listen() and attaches it once", () => {
			const deferredWindow = Object.assign(createFrameWindow(), {
				addEventListener: vi.fn(),
				removeEventListener: vi.fn(),
			});
			const deferred = new Messenger(
				"deferred-uid",
				deferredWindow,
				"https://consumer.com",
				undefined,
				false,
			);
			expect(deferredWindow.addEventListener).not.toHaveBeenCalled();
			deferred.listen();
			deferred.listen();
			const attached = () =>
				deferredWindow.addEventListener.mock.calls.map(([type]) => type);
			expect(attached()).toEqual(["message", "pagehide", "pageshow"]);
			deferred.destroy();
			deferred.listen();
			expect(attached()).toEqual(["message", "pagehide", "pageshow"]);
		});
	});

	describe("send", () => {
		let targetWindow: SourceWindow;

		beforeEach(() => {
			targetWindow = createSourceWindow();
		});

		it("should timeout if no response", async () => {
			vi.useFakeTimers();

			const sendPromise = messenger.send(
				targetWindow,
				"https://target.com",
				"test",
				{},
				100,
			);

			vi.advanceTimersByTime(100);

			await expect(sendPromise).rejects.toThrow(
				forgeFrameError("CLOSED", "timed out"),
			);
		});
		it("should throw if messenger is destroyed", async () => {
			messenger.destroy();

			await expect(
				messenger.send(targetWindow, "https://target.com", "test"),
			).rejects.toThrow(
				forgeFrameError("CLOSED", "Messenger has been destroyed"),
			);
		});

		it("stops a send when JSON conversion destroys the messenger", async () => {
			vi.useFakeTimers();
			await expect(
				messenger.send(targetWindow, "https://target.com", "test", {
					toJSON() {
						messenger.destroy();
						return { converted: true };
					},
				}),
			).rejects.toThrow(forgeFrameError("CLOSED", "Messenger destroyed"));
			expect(targetWindow.postMessage).not.toHaveBeenCalled();
			expect(vi.getTimerCount()).toBe(0);
		});

		// A later release may give an error another shape. Dropping the answer
		// would leave the caller waiting for ever.
		it.each([
			[{ message: "Declined", code: 42 }, Error, "Declined"],
			[{ message: "Declined", code: ["a"] }, Error, "Declined"],
			[{ code: "LATER_CODE" }, ForgeFrameError, "without a message"],
			[{ message: 1 }, Error, "without a message"],
			["Declined", Error, "without a message"],
			[[], Error, "without a message"],
			[null, Error, "without a message"],
		])(
			"rejects when an answer carries the unusual error %j",
			async (error, type, message) => {
				const targetWindow = createSourceWindow();
				const sendPromise = messenger.send(
					targetWindow,
					"https://target.com",
					"errorTest",
					{},
				);
				respondTo(targetWindow, null, { error });
				const failure = await sendPromise.catch((reason: unknown) => reason);
				expect(failure).toBeInstanceOf(Error);
				expect((failure as Error).constructor).toBe(type);
				expect((failure as Error).message).toContain(message);
			},
		);

		it("should propagate errors from response", async () => {
			vi.useFakeTimers();

			const sendPromise = messenger.send(
				targetWindow,
				"https://target.com",
				"errorTest",
			);

			respondTo(targetWindow, null, { error: { message: "Handler failed" } });

			await expect(sendPromise).rejects.toThrow("Handler failed");
		});

		it("should ignore responses from unexpected source windows", async () => {
			const sendPromise = messenger.send(
				targetWindow,
				"https://target.com",
				"sourceCheck",
			);

			respondTo(
				targetWindow,
				{ from: "spoofed" },
				{ source: createSourceWindow() },
			);

			respondTo(targetWindow, { from: "trusted" });

			await expect(sendPromise).resolves.toEqual({ from: "trusted" });
		});

		it("should ignore responses from unexpected origins for fixed target domains", async () => {
			const sendPromise = messenger.send(
				targetWindow,
				"https://target.com",
				"originCheck",
			);

			respondTo(
				targetWindow,
				{ from: "wrong-origin" },
				{ origin: "https://host.com" },
			);

			respondTo(targetWindow, { from: "trusted-origin" });

			await expect(sendPromise).resolves.toEqual({ from: "trusted-origin" });
		});

		it.each(["*", "/", "target.com", ""])(
			'should reject the non-URL target "%s" before posting',
			async (targetOrigin) => {
				vi.useFakeTimers();
				await expect(
					messenger.send(targetWindow, targetOrigin, "invalidTarget"),
				).rejects.toThrow(
					forgeFrameError(
						"VALIDATION",
						`Cannot send "invalidTarget": target origin "${targetOrigin}" is not an absolute URL`,
					),
				);

				expect(targetWindow.postMessage).not.toHaveBeenCalled();
				// No acknowledgement timeout was left behind for the refused send.
				expect(vi.getTimerCount()).toBe(0);
			},
		);

		it.each(["data:text/plain,hi", "about:blank"])(
			'should reject the opaque-origin target "%s" before posting',
			async (targetOrigin) => {
				vi.useFakeTimers();
				await expect(
					messenger.send(targetWindow, targetOrigin, "opaqueTarget"),
				).rejects.toThrow(
					forgeFrameError(
						"ORIGIN_REJECTED",
						`Cannot send "opaqueTarget": target origin "${targetOrigin}" is opaque`,
					),
				);

				expect(targetWindow.postMessage).not.toHaveBeenCalled();
				// No acknowledgement timeout was left behind for the refused send.
				expect(vi.getTimerCount()).toBe(0);
			},
		);

		it("should normalize URL-like targetOrigin values when matching response origins", async () => {
			const sendPromise = messenger.send(
				targetWindow,
				"https://TARGET.com/path/to/page?foo=bar#hash",
				"normalizedOrigin",
			);

			expect(targetWindow.postMessage.mock.calls[0]?.[1]).toBe(
				"https://target.com",
			);

			respondTo(targetWindow, { ok: "normalized" });

			await expect(sendPromise).resolves.toEqual({ ok: "normalized" });
		});

		it("should cleanup pending request when postMessage throws", async () => {
			vi.useFakeTimers();
			const postMessageError = new Error("postMessage blocked");
			targetWindow = Object.assign(createFrameWindow(), {
				postMessage: vi.fn(() => {
					throw postMessageError;
				}),
			});

			await expect(
				messenger.send(targetWindow, "https://target.com", "throwing-send"),
			).rejects.toThrow("postMessage blocked");

			// The acknowledgement timeout armed for the send was cleared.
			expect(vi.getTimerCount()).toBe(0);
		});
	});

	describe("requests to a window that reports itself closed", () => {
		const TARGET_ORIGIN = "https://target.com";
		let closedWindow: SourceWindow;

		beforeEach(() => {
			vi.useFakeTimers();
			closedWindow = Object.assign(createFrameWindow({ closed: true }), {
				postMessage: vi.fn(),
			});
		});

		/** Records when a request rejects, on the fake clock, and with what. */
		function trackRejection(request: Promise<unknown>) {
			const start = Date.now();
			const onRejected = vi.fn();
			request.catch((error: unknown) => onRejected(Date.now() - start, error));
			return onRejected;
		}

		it.each([
			["the default timeout", undefined, 1000],
			["no timeout", null, 1000],
			["a shorter timeout", 5, 5],
		])(
			"rejects a send with %s as CLOSED within one second",
			async (_label, timeout, expected) => {
				const onRejected = trackRejection(
					messenger.send(closedWindow, TARGET_ORIGIN, "test", {}, timeout),
				);

				await vi.advanceTimersByTimeAsync(20_000);

				expect(onRejected).toHaveBeenCalledExactlyOnceWith(
					expected,
					forgeFrameError("CLOSED", `timed out after ${expected}ms`),
				);
			},
		);

		it("still posts to a closing window and resolves with its answer", async () => {
			const request = messenger.send(closedWindow, TARGET_ORIGIN, "test");
			await vi.advanceTimersByTimeAsync(900);
			respondTo(closedWindow, "answered");

			await expect(request).resolves.toBe("answered");
			expect(vi.getTimerCount()).toBe(0);
		});

		it("rejects a remote call after one second and leaves no timers", async () => {
			const bridge = new FunctionBridge(messenger, () => true);
			const remote = bridge.deserialize(
				{ __forgeframe_wire_type__: "function", id: "remote", name: "remote" },
				closedWindow,
				TARGET_ORIGIN,
			);
			const onRejected = trackRejection(Promise.resolve(remote()));

			await vi.advanceTimersByTimeAsync(1000);

			expect(onRejected).toHaveBeenCalledExactlyOnceWith(
				1000,
				forgeFrameError("CLOSED"),
			);
			expect(vi.getTimerCount()).toBe(0);
		});

		it("keeps the ten-second timeout for an open window", async () => {
			const onRejected = trackRejection(
				messenger.send(createSourceWindow(), TARGET_ORIGIN, "test"),
			);

			await vi.advanceTimersByTimeAsync(20_000);

			expect(onRejected).toHaveBeenCalledExactlyOnceWith(
				10_000,
				forgeFrameError("CLOSED"),
			);
		});
	});

	describe("a window that says its page is shown again", () => {
		it("gets its unanswered requests again, and no other window does", () => {
			const [restored, other] = [createSourceWindow(), createSourceWindow()];
			for (const target of [restored, other])
				messenger
					.send(target, "https://host.com", "pay")
					.catch(() => undefined);
			const [first] = restored.postMessage.mock.calls;

			messenger.repeatPending(restored);

			expect(restored.postMessage.mock.calls[1]).toEqual(first);
			expect(other.postMessage).toHaveBeenCalledOnce();
		});

		it("gets the full time for each repeated answer", async () => {
			vi.useFakeTimers();
			const restored = createSourceWindow();
			const rejected = vi.fn();
			messenger.send(restored, "https://host.com", "pay").catch(rejected);
			await vi.advanceTimersByTimeAsync(9_000);
			messenger.repeatPending(restored);

			await vi.advanceTimersByTimeAsync(9_999);
			expect(rejected).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(1);
			expect(rejected).toHaveBeenCalledOnce();
		});

		it("gets nothing while this page is kept too, and everything once after it", () => {
			const restored = createSourceWindow();
			const page = createFrameWindow();
			const kept = new Messenger("test-uid", page, "https://consumer.com");
			onTestFinished(() => kept.destroy());
			kept.send(restored, "https://host.com", "pay").catch(() => undefined);
			const transition = (type: string) =>
				page.dispatchEvent(Object.assign(new Event(type), { persisted: true }));

			transition("pagehide");
			kept.repeatPending(restored);
			expect(restored.postMessage).toHaveBeenCalledOnce();
			transition("pageshow");
			expect(restored.postMessage).toHaveBeenCalledTimes(2);
		});

		it("gets no answer, and its earlier requests still count as new", async () => {
			const restored = createSourceWindow();
			const [told, paid] = [vi.fn(), vi.fn()];
			messenger.on(MESSAGE_NAME.RESTORED, told);
			messenger.on("pay", paid);

			dispatchMessage(
				encodeRequest(MESSAGE_NAME.RESTORED, { id: "page.2" }),
				restored,
			);
			dispatchMessage(encodeRequest("pay", { id: "page.1" }), restored);
			await vi.waitFor(() =>
				expect(restored.postMessage).toHaveBeenCalledOnce(),
			);

			expect(told).toHaveBeenCalledOnce();
			expect(paid).toHaveBeenCalledOnce();
		});
	});

	describe("rejectPending", () => {
		it("rejects only pending requests of the named type sent to that window", async () => {
			const replaced = createSourceWindow();
			const other = createSourceWindow();
			const settled = (promise: Promise<unknown>) =>
				promise.then(
					() => "resolved",
					(error: Error) => error.message,
				);
			const replacedCall = settled(
				messenger.send(replaced, "https://host.com", "call", {}, null),
			);
			const replacedProps = settled(
				messenger.send(replaced, "https://host.com", "props", {}, null),
			);
			const otherCall = settled(
				messenger.send(other, "https://host.com", "call", {}, null),
			);
			let laterSettled = false;
			void Promise.all([replacedProps, otherCall]).then(() => {
				laterSettled = true;
			});

			messenger.rejectPending("call", replaced, new Error("Host reconnected"));

			await expect(replacedCall).resolves.toBe("Host reconnected");
			await Promise.resolve();
			expect(laterSettled).toBe(false);
			messenger.destroy();
			await expect(replacedProps).resolves.toBe("Messenger destroyed");
			await expect(otherCall).resolves.toBe("Messenger destroyed");
		});
	});

	describe("resolvePending", () => {
		it("resolves only pending requests of the named type, sent to any window", async () => {
			const replaced = createSourceWindow();
			const props = messenger.send(
				replaced,
				"https://host.com",
				"props",
				{},
				null,
			);
			const call = messenger
				.send(replaced, "https://host.com", "call", {}, null)
				.catch((error: Error) => error.message);
			const moved = messenger.send(
				createSourceWindow(),
				"https://host.com",
				"props",
				{},
				null,
			);
			messenger.resolvePending("props", { success: true });
			await expect(props).resolves.toEqual({ success: true });
			await expect(moved).resolves.toEqual({ success: true });
			messenger.destroy();
			await expect(call).resolves.toBe("Messenger destroyed");
		});
	});

	describe("post", () => {
		it("should send one-way message without waiting", () => {
			const targetWindow = createSourceWindow();

			messenger.post(targetWindow, "https://target.com", "notify", {
				event: "update",
			});

			expect(targetWindow.postMessage).toHaveBeenCalledWith(
				expect.stringContaining("forgeframe:"),
				"https://target.com",
			);
		});
		it("should throw if messenger is destroyed", () => {
			messenger.destroy();

			const targetWindow = createSourceWindow();

			expect(() =>
				messenger.post(targetWindow, "https://target.com", "test"),
			).toThrow(forgeFrameError("CLOSED", "Messenger has been destroyed"));
		});

		it.each(["*", "/", "target.com"])(
			'should reject the non-URL target "%s" before posting',
			(targetOrigin) => {
				const targetWindow = createSourceWindow();

				expect(() =>
					messenger.post(targetWindow, targetOrigin, "notify"),
				).toThrow(
					forgeFrameError(
						"VALIDATION",
						`Cannot send "notify": target origin "${targetOrigin}" is not an absolute URL`,
					),
				);
				expect(targetWindow.postMessage).not.toHaveBeenCalled();
			},
		);

		it("should reject an opaque-origin target before posting", () => {
			const targetWindow = createSourceWindow();

			expect(() =>
				messenger.post(targetWindow, "data:text/plain,hi", "notify"),
			).toThrow(
				forgeFrameError(
					"ORIGIN_REJECTED",
					'Cannot send "notify": target origin "data:text/plain,hi" is opaque',
				),
			);
			expect(targetWindow.postMessage).not.toHaveBeenCalled();
		});
	});

	describe("on", () => {
		it("should send response back to source", async () => {
			const handler = vi.fn().mockReturnValue({ response: "data" });

			messenger.on("testMessage", handler);

			const targetWindow = createSourceWindow();

			const request = encodeRequest("testMessage");

			dispatchMessage(request, targetWindow, "https://sender.com");

			await vi.waitFor(() =>
				expect(targetWindow.postMessage).toHaveBeenCalledWith(
					expect.stringContaining("forgeframe:"),
					"https://sender.com",
				),
			);

			const response = readPosted(targetWindow);

			expect(response.type).toBe(MESSAGE_TYPE.RESPONSE);
			expect(response.data).toEqual({ response: "data" });
		});

		it("should send error response on handler failure", async () => {
			const handler = vi.fn().mockRejectedValue(new Error("Handler error"));

			messenger.on("testMessage", handler);

			const targetWindow = createSourceWindow();

			const request = encodeRequest("testMessage");

			dispatchMessage(request, targetWindow, "https://sender.com");

			await vi.waitFor(() =>
				expect(targetWindow.postMessage).toHaveBeenCalledOnce(),
			);
			const response = readPosted(targetWindow);

			expect(response.error).toEqual({
				message: "Handler error",
				cause: { name: "Error" },
			});
		});

		it("answers with VALIDATION when a handler's result cannot be encoded", async () => {
			messenger.on("testMessage", () => ({ total: 1n }));
			const sourceWindow = createSourceWindow();
			dispatchMessage(
				encodeRequest("testMessage"),
				sourceWindow,
				"https://sender.com",
			);

			await vi.waitFor(() =>
				expect(sourceWindow.postMessage).toHaveBeenCalledOnce(),
			);
			expect(readPosted(sourceWindow).error).toEqual({
				code: "VALIDATION",
				message: expect.stringMatching(
					/^Could not serialize response for "testMessage": .*BigInt/,
				),
			});
		});

		it("preserves immediate synchronous failures and one-await successful responses", async () => {
			messenger.on("syncError", () => {
				throw new Error("sync failure");
			});
			messenger.on("syncResult", () => 42);
			const sourceWindow = createSourceWindow();
			const { postMessage } = sourceWindow;
			dispatchMessage(
				encodeRequest("syncError"),
				sourceWindow,
				"https://sender.com",
			);
			expect(postMessage).toHaveBeenCalledTimes(1);
			dispatchMessage(
				encodeRequest("syncResult"),
				sourceWindow,
				"https://sender.com",
			);
			expect(postMessage).toHaveBeenCalledTimes(1);
			await Promise.resolve();
			expect(postMessage).toHaveBeenCalledTimes(2);
		});
	});

	describe("message filtering", () => {
		it("should ignore messages from same window", () => {
			const handler = vi.fn();
			messenger.on("test", handler);

			const request = encodeRequest("test");

			dispatchMessage(request, mockWindow);

			expect(handler).not.toHaveBeenCalled();
			expect(mockWindow.postMessage).not.toHaveBeenCalled();

			dispatchMessage(request, createSourceWindow());
			expect(handler).toHaveBeenCalledOnce();
		});

		it("should ignore non-ForgeFrame messages", () => {
			const handler = vi.fn();
			messenger.on("test", handler);

			const sourceWindow = createSourceWindow();
			dispatchMessage("not a forgeframe message", sourceWindow);
			dispatchMessage({ type: "other" }, sourceWindow);

			expect(handler).not.toHaveBeenCalled();
			expect(sourceWindow.postMessage).not.toHaveBeenCalled();
		});

		it("answers a request without a handler with VERSION_MISMATCH", () => {
			const targetWindow = createSourceWindow();

			const request = encodeRequest("unknownMessage");

			dispatchMessage(request, targetWindow);

			// A newer peer's request fails fast with a coded reply.
			const response = readPosted(targetWindow);
			expect(response.type).toBe("response");
			expect(response.id).toBe("req-1");
			expect(response.error).toMatchObject({
				code: "VERSION_MISMATCH",
				message: expect.stringContaining('"unknownMessage" request'),
			});
		});
	});

	describe("origin validation", () => {
		it("should reject messages from untrusted origins", () => {
			const handler = vi.fn();
			messenger.on("test", handler);

			const request = encodeRequest("test", { data: { data: "value" } });

			const sourceWindow = createSourceWindow();
			dispatchMessage(request, sourceWindow, "https://malicious.com");

			expect(handler).not.toHaveBeenCalled();
			expect(sourceWindow.postMessage).not.toHaveBeenCalled();

			// The same request from a trusted origin reaches the handler.
			dispatchMessage(request, sourceWindow);
			expect(handler).toHaveBeenCalledOnce();
		});

		it("should ignore a trusted message whose source cannot receive replies", () => {
			const handler = vi.fn();
			messenger.on("test", handler);
			const request = encodeRequest("test");

			dispatchMessage(request, null);
			dispatchMessage(request, {} as Window);
			expect(handler).not.toHaveBeenCalled();

			dispatchMessage(request, createSourceWindow());
			expect(handler).toHaveBeenCalledOnce();
		});
		it("should use event origin instead of claimed message source domain", () => {
			const handler = vi.fn().mockReturnValue({ ok: true });
			messenger.on("test", handler);

			const sourceWindow = createSourceWindow();
			const request = encodeRequest("test", {
				data: { data: "value" },
				domain: "https://spoofed.example.com",
			});

			dispatchMessage(request, sourceWindow, "https://host.com");

			expect(handler).toHaveBeenCalledWith(
				{ data: "value" },
				{ uid: "test-uid", domain: "https://host.com", window: sourceWindow },
			);
		});
		it("should allow adding trusted domains dynamically", () => {
			const handler = vi.fn().mockReturnValue({ ok: true });
			messenger.on("test", handler);

			const request = encodeRequest("test", { data: { data: "value" } });

			// Initially untrusted
			dispatchMessage(request, createSourceWindow(), "https://new-trusted.com");
			expect(handler).not.toHaveBeenCalled();

			// Add trust
			messenger.addTrustedOrigin("https://new-trusted.com");

			// Now should work
			dispatchMessage(request, createSourceWindow(), "https://new-trusted.com");
			expect(handler).toHaveBeenCalled();
		});
		it("should stop trusting a dynamically added string domain after removal", () => {
			const handler = vi.fn().mockReturnValue({ ok: true });
			messenger.on("test-remove-string", handler);

			const request = encodeRequest("test-remove-string");
			const source = createSourceWindow();

			messenger.addTrustedOrigin("https://remove-string.com");
			dispatchMessage(request, source, "https://remove-string.com");
			expect(handler).toHaveBeenCalledTimes(1);

			messenger.removeTrustedOrigin("https://remove-string.com");
			dispatchMessage(request, source, "https://remove-string.com");
			expect(handler).toHaveBeenCalledTimes(1);
		});

		it.each([
			["this window", /trusted-global\.com$/g],
			["another window", runInNewContext("/trusted-global\\.com$/g") as RegExp],
		])(
			"should handle global RegExp trusted domain patterns from %s consistently",
			(_window, trustedPattern) => {
				const regexMessenger = new Messenger(
					"regex-global-uid",
					mockWindow,
					"https://consumer.com",
					trustedPattern,
				);

				const handler = vi.fn().mockReturnValue({ ok: true });
				regexMessenger.on("test", handler);

				const request = encodeRequest("test", { uid: "regex-global-uid" });
				const sourceWindow = createSourceWindow();

				dispatchMessage(request, sourceWindow, "https://trusted-global.com");
				dispatchMessage(request, sourceWindow, "https://trusted-global.com");

				expect(handler).toHaveBeenCalledTimes(2);

				regexMessenger.destroy();
			},
		);
	});

	describe("origin pattern rejection", () => {
		it.each([
			{
				pattern: "https://*.trusted.com",
				origin: "https://evil.com",
			},
			{
				pattern: "https://*.trusted.com",
				origin: "https://trusted.com.evil.com",
			},
			{ pattern: "https://*.trusted.com", origin: "https://trusted.com" },
			{
				pattern: "https://*.trusted.com",
				origin: "http://api.trusted.com",
			},
			{ pattern: /^https:\/\/.*\.trusted\.com$/, origin: "https://evil.com" },
			{
				pattern: /^https:\/\/.*\.trusted\.com$/,
				origin: "https://trusted.com.evil.com",
			},
		])("$pattern does not admit $origin", ({ pattern, origin }) => {
			const patternMessenger = new Messenger(
				"pattern-uid",
				mockWindow,
				"https://consumer.com",
				pattern,
			);
			const handler = vi.fn();
			patternMessenger.on("test", handler);
			const sourceWindow = createSourceWindow();
			const request = encodeRequest("test", { uid: "pattern-uid" });

			try {
				dispatchMessage(request, sourceWindow, origin);

				expect(handler).not.toHaveBeenCalled();
				expect(sourceWindow.postMessage).not.toHaveBeenCalled();

				// A matching origin with the same request reaches the handler.
				dispatchMessage(request, sourceWindow, "https://api.trusted.com");
				expect(handler).toHaveBeenCalledOnce();
			} finally {
				patternMessenger.destroy();
			}
		});
	});

	describe("destroy", () => {
		it("should reject all pending requests", async () => {
			vi.useFakeTimers();

			const targetWindow = createSourceWindow();

			const sendPromise = messenger.send(
				targetWindow,
				"https://target.com",
				"test",
			);

			messenger.destroy();

			await expect(sendPromise).rejects.toThrow(
				forgeFrameError("CLOSED", "Messenger destroyed"),
			);
		});

		it("should be idempotent", () => {
			messenger.destroy();
			messenger.destroy();

			expect(
				vi
					.mocked(mockWindow.removeEventListener)
					.mock.calls.map(([type]) => type),
			).toEqual(["message", "pagehide", "pageshow"]);
		});

		it("should stop handling requests and refuse new messages", async () => {
			const handler = vi.fn(() => ({ ok: true }));
			const source = createSourceWindow();
			messenger.on("test", handler);
			const request = encodeRequest("test");
			dispatchMessage(request, source);
			expect(handler).toHaveBeenCalledOnce();
			await vi.waitFor(() => expect(source.postMessage).toHaveBeenCalledOnce());

			messenger.destroy();
			dispatchMessage(request, source);

			expect(handler).toHaveBeenCalledOnce();
			expect(source.postMessage).toHaveBeenCalledOnce();
		});
	});
});
