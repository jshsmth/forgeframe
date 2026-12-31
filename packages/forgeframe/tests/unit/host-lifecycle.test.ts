/**
 * Lifecycle tests for `@/core/host` runtime behavior.
 *
 * Covers consumer control channels, props synchronization/subscriber behavior, and consumer window resolution rules.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FunctionBridge } from "@/communication/bridge";
import { type MessageHandler, Messenger } from "@/communication/messenger";
import { MESSAGE_NAME } from "@/constants";
import { isHost } from "@/core/host";
import { getHost, initHost } from "@/core/host/bootstrap";
import type { HostComponent } from "@/core/host/component";
import * as hostSecurity from "@/core/host/security";
import { prop } from "@/props/prop";
import { createDeferred } from "@/utils/promise";
import { buildWindowName } from "@/window/name-payload";
import { forgeFrameError } from "../forgeframe-error";
import { createHost, createPayload } from "../host-fixtures";
import { requireValue } from "../require-value";

const originalWindowName = window.name;
type HandlerSource = Parameters<MessageHandler>[1];

beforeEach(() => {
	// Passes through, recording the handlers each messenger registers.
	vi.spyOn(Messenger.prototype, "on");
});

/**
 * The PROPS handler the test's host registered, called as its messenger would.
 * Only hosts register one, and each test creates one host.
 */
function hostPropsHandler(): MessageHandler {
	const handlers = vi
		.mocked(Messenger.prototype.on)
		.mock.calls.filter(([name]) => name === MESSAGE_NAME.PROPS);
	expect(handlers).toHaveLength(1);
	return requireValue(handlers[0]?.[1]);
}

/** The test window, except for the members in `overrides`. */
function windowWith(overrides: Partial<Window>): Window {
	return new Proxy(window, {
		get: (target, key) =>
			Object.hasOwn(overrides, key)
				? Reflect.get(overrides, key)
				: Reflect.get(target, key),
	});
}

/** Reads a runtime's live props object, which `ready` resolves to, before it settles. */
function readLiveProps(host: object): Record<string, unknown> {
	return (host as { propsRuntime: { props: Record<string, unknown> } })
		.propsRuntime.props;
}

/**
 * Creates a host whose verified bootstrap response carries the given props.
 * Await `ready` before relying on the bootstrapped snapshot.
 */
function createBootstrappingHost(
	props: Record<string, unknown>,
	options: Parameters<typeof createHost>[0] = {},
): HostComponent<Record<string, unknown>> {
	vi.spyOn(Messenger.prototype, "send").mockResolvedValueOnce({ props });
	return createHost(options);
}

/**
 * Creates a host and waits for its verified bootstrap to deliver the props.
 */
async function createBootstrappedHost(
	props: Record<string, unknown> = { amount: 10 },
	options: Parameters<typeof createHost>[0] = {},
): Promise<HostComponent<Record<string, unknown>>> {
	const host = createBootstrappingHost(props, options);
	await host.ready;
	return host;
}

function createMessageSource(
	windowRef: Window,
	domain = windowRef.location?.origin ?? "https://consumer.example.com",
): HandlerSource {
	return {
		uid: "consumer-source",
		domain,
		window: windowRef,
	};
}

afterEach(() => {
	getHost()?.destroy();
	window.name = originalWindowName;
});

describe("Host lifecycle behavior", () => {
	it("keeps consumer-only fields out of an acknowledged update that outlives a pending bootstrap", async () => {
		const bootstrap = createDeferred<{
			props: { amount: number; local: string };
		}>();
		vi.spyOn(Messenger.prototype, "send").mockImplementation(
			() => bootstrap.promise,
		);
		const host = createHost({
			propDefinitions: {
				amount: prop.number(),
				local: { schema: prop.string(), sendToHost: false },
			},
		});
		try {
			const propsHandler = hostPropsHandler();
			expect(
				propsHandler(
					{ amount: 42, local: "new private" },
					createMessageSource(window),
				),
			).toEqual({ success: true });
			expect(readLiveProps(host)).toEqual({ amount: 42 });
			bootstrap.resolve({ props: { amount: 10, local: "old private" } });
			expect(await host.ready).toEqual({ amount: 42 });
		} finally {
			host.destroy();
		}
	});

	it("drops a then field from an unchecked consumer, so ready still resolves", async () => {
		const host = await createBootstrappedHost(
			// biome-ignore lint/suspicious/noThenProperty: checks the reserved name
			{ then: "not a promise", children: "jsx", amount: 2 },
			{ propDefinitions: "unchecked" },
		);
		try {
			expect(await host.ready).toEqual({ amount: 2 });
		} finally {
			host.destroy();
		}
	});

	it("notifies subscribers once when bootstrap completes", async () => {
		const bootstrap = createDeferred<{ props: { amount: number } }>();
		vi.spyOn(Messenger.prototype, "send").mockImplementation(
			() => bootstrap.promise,
		);
		const host = createHost();
		try {
			const notifications: unknown[] = [];
			host.onProps((props) => {
				notifications.push(props.amount);
			});
			const propsHandler = hostPropsHandler();
			expect(propsHandler({ amount: 42 }, createMessageSource(window))).toEqual(
				{ success: true },
			);
			expect(notifications).toEqual([]);

			bootstrap.resolve({ props: { amount: 10 } });
			await host.ready;

			expect(notifications).toEqual([42]);
		} finally {
			host.destroy();
		}
	});

	it("keeps the channel metadata in window.name after host initialization", async () => {
		const bootstrapWindowName = buildWindowName(createPayload());
		window.name = bootstrapWindowName;

		vi.spyOn(hostSecurity, "resolveConsumerWindow").mockReturnValue(window);
		const sendSpy = vi
			.spyOn(Messenger.prototype, "send")
			.mockResolvedValueOnce({ props: { amount: 42 } })
			.mockResolvedValue(undefined);

		const host = requireValue(
			initHost({ props: { amount: prop.number() }, consumerOrigins: "*" }),
		);

		expect(window.name).toBe(bootstrapWindowName);
		expect(isHost()).toBe(true);
		expect(getHost()?.uid).toBe(host.uid);
		expect((await host.ready).amount).toBe(42);
		expect(window.name).toBe(bootstrapWindowName);
		await vi.waitFor(() =>
			expect(sendSpy.mock.calls.map(([, , name]) => name)).toContain(
				MESSAGE_NAME.INIT,
			),
		);
	});

	it("should not create a host instance for invalid bootstrap payloads", () => {
		const invalidName = "__forgeframe__not-valid-base64";
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		window.name = invalidName;

		expect(initHost({ props: "unchecked", consumerOrigins: "*" })).toBeNull();
		expect(isHost()).toBe(false);
		expect(getHost()).toBeNull();
		expect(window.name).toBe(invalidName);
		expect(errorSpy).toHaveBeenCalledWith(
			"Failed to parse ForgeFrame payload from window.name",
		);
	});

	it("requires same-origin props on a verified same-origin host", async () => {
		window.name = buildWindowName(
			createPayload({ consumerDomain: window.location.origin }),
		);
		vi.spyOn(hostSecurity, "resolveConsumerWindow").mockReturnValue(window);
		vi.spyOn(Messenger.prototype, "send").mockResolvedValueOnce({
			props: { label: "visible" },
		});
		vi.spyOn(console, "error").mockImplementation(() => {});
		const host = requireValue(
			initHost({
				props: {
					label: prop.string(),
					secret: { schema: prop.string(), deliverTo: "same-origin" },
				},
				consumerOrigins: window.location.origin,
				autoInit: false,
			}),
		);

		await expect(host.ready).rejects.toThrow(
			forgeFrameError("VALIDATION", "Validation failed: secret: Required"),
		);
		expect(host.consumerOrigin).toBe(window.location.origin);
		expect(getHost()).toBeNull();
	});

	it("neither expects nor accepts props withheld from a cross-origin host", async () => {
		const crossOriginConsumerWindow = windowWith({
			postMessage: vi.fn(),
			location: { ...window.location, origin: "https://consumer.example.com" },
		});

		const host = createBootstrappingHost(
			{ label: "visible", secret: "stale", partner: "stale" },
			{
				consumerWindow: crossOriginConsumerWindow,
				propDefinitions: {
					label: prop.string(),
					secret: { schema: prop.string(), deliverTo: "same-origin" },
					partner: {
						schema: prop.string(),
						deliverTo: "https://partner.example.com",
					},
				},
			},
		);
		const hostProps = await host.ready;

		expect(hostProps).toEqual({ label: "visible" });
	});

	it("should isolate failing props subscribers and continue notifying others", async () => {
		const host = await createBootstrappedHost();
		const propsHandler = hostPropsHandler();

		const throwingSubscriber = vi.fn(() => {
			throw new Error("subscriber failed");
		});
		const healthySubscriber = vi.fn();
		const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

		host.onProps(throwingSubscriber);
		host.onProps(healthySubscriber);

		const result = propsHandler({ amount: 77 }, createMessageSource(window));

		expect(result).toEqual({ success: true });
		expect(throwingSubscriber).toHaveBeenCalled();
		expect(healthySubscriber).toHaveBeenCalledWith({ amount: 77 });
		expect(consoleSpy).toHaveBeenCalledWith(
			"Error in props handler:",
			expect.any(Error),
		);
	});

	it.each([undefined, null, "handler", {}])(
		"rejects the onProps() handler %s when it is added",
		(handler) => {
			vi.spyOn(Messenger.prototype, "send").mockResolvedValue({ props: {} });
			vi.spyOn(hostSecurity, "resolveConsumerWindow").mockReturnValue(window);
			window.name = buildWindowName(createPayload());
			const host = requireValue(initHost({ props: {}, consumerOrigins: "*" }));
			expect(() => host.onProps(handler as never)).toThrow(
				forgeFrameError(
					"VALIDATION",
					"The onProps() handler must be a function",
				),
			);
		},
	);

	it.each(["promise", "thenable"])(
		"should isolate a rejected async props subscriber returning a %s",
		async (kind) => {
			const host = await createBootstrappedHost();
			const error = new Error("Async subscriber failure");
			const consoleSpy = vi
				.spyOn(console, "error")
				.mockImplementation(() => {});
			const order: string[] = [];
			host.onProps(() => {
				order.push("failing");
				return kind === "promise"
					? Promise.reject(error)
					: {
							// biome-ignore lint/suspicious/noThenProperty: Exercise subscriber rejection from an intentional thenable.
							then: (_resolve: unknown, reject: (error: Error) => void) =>
								reject(error),
						};
			});
			host.onProps(() => {
				order.push("healthy");
			});
			const propsHandler = hostPropsHandler();
			expect(propsHandler({ amount: 77 }, createMessageSource(window))).toEqual(
				{ success: true },
			);
			expect(order).toEqual(["failing", "healthy"]);
			expect((await host.ready).amount).toBe(77);
			await vi.waitFor(() =>
				expect(consoleSpy).toHaveBeenCalledWith(
					"Error in props handler:",
					error,
				),
			);
		},
	);

	it("should cancel subscriptions and retain rejection handling after destruction", async () => {
		const host = await createBootstrappedHost();
		const cancelled = vi.fn();
		host.onProps(cancelled)();
		let rejectObserver: ((error: Error) => void) | undefined;
		host.onProps(
			() =>
				new Promise<void>((_resolve, reject) => {
					rejectObserver = reject;
				}),
		);
		const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const propsHandler = hostPropsHandler();
		expect(propsHandler({ amount: 78 }, createMessageSource(window))).toEqual({
			success: true,
		});
		expect(cancelled).not.toHaveBeenCalled();
		host.destroy();
		const error = new Error("Observer settled after teardown");
		rejectObserver?.(error);
		await vi.waitFor(() =>
			expect(consoleSpy).toHaveBeenCalledWith("Error in props handler:", error),
		);
	});

	it("should reject invalid PROPS updates before mutating hostProps", async () => {
		const typedHost = await createBootstrappedHost(
			{ amount: 10 },
			{ propDefinitions: { amount: { schema: prop.number() } } },
		);
		const propsHandler = hostPropsHandler();
		const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

		expect(() =>
			propsHandler({ amount: "bad-update" }, createMessageSource(window)),
		).toThrow(
			forgeFrameError(
				"VALIDATION",
				"Validation failed: amount: Expected number, got string",
			),
		);
		expect(await typedHost.ready).toEqual({ amount: 10 });
		expect(consoleSpy).toHaveBeenCalledWith(
			"Error deserializing props:",
			expect.any(Error),
		);
		typedHost.destroy();
	});

	it("should ignore repeated destroy calls after first cleanup", () => {
		const host = createHost();
		const messengerDestroySpy = vi.spyOn(Messenger.prototype, "destroy");
		const bridgeDestroySpy = vi.spyOn(FunctionBridge.prototype, "destroy");

		host.destroy();
		host.destroy();

		expect(messengerDestroySpy).toHaveBeenCalledTimes(1);
		// The host's function bridge and its peer bridge, each destroyed once.
		expect(bridgeDestroySpy).toHaveBeenCalledTimes(2);
		expect(new Set(bridgeDestroySpy.mock.contexts).size).toBe(2);
	});

	it("should return null when initHost is called outside ForgeFrame context", () => {
		window.name = "standalone-window";

		const host = initHost({ props: "unchecked", consumerOrigins: "*" });

		expect(host).toBeNull();
	});

	it("should fail soft when consumer window cannot be resolved", () => {
		window.name = buildWindowName(createPayload());
		const addEventListenerSpy = vi.spyOn(window, "addEventListener");
		// The test page has neither a parent nor an opener, so it has no consumer.
		const resolveConsumerWindow = vi.spyOn(
			hostSecurity,
			"resolveConsumerWindow",
		);

		const host = initHost({ props: "unchecked", consumerOrigins: "*" });
		const messageAddCount = addEventListenerSpy.mock.calls.filter(
			([eventName]) => eventName === "message",
		).length;

		expect(resolveConsumerWindow).toHaveBeenCalledOnce();
		// jsdom's missing opener reads as undefined; browsers give null.
		expect(resolveConsumerWindow.mock.results[0]?.value ?? null).toBeNull();
		expect(host).toBeNull();
		expect(getHost()).toBeNull();
		expect(messageAddCount).toBe(0);
	});
});
