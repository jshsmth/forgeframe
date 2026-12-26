/**
 * Integration tests for consumer-to-host function prop bridging.
 *
 * Verifies host-side invocation of a consumer callback through the real window
 * bridge, including async results and thrown errors.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { deserializeMessage } from "@/communication/protocol";
import { create, prop } from "@/index";
import type { PropsDefinition } from "@/types";
import { forgeFrameError } from "../forgeframe-error";
import {
	createIframeIntegrationHarness,
	type IframeIntegrationHarness,
} from "./helpers";

type CallbackPayload = {
	orderId: string;
	amount: number;
};

type CallbackResult = {
	approved: boolean;
	receipt: string;
};

type CallbackBridgeProps = {
	onApprove: (payload: CallbackPayload) => Promise<CallbackResult>;
	label?: string;
};

const CALLBACK_PROP_DEFINITIONS: PropsDefinition<CallbackBridgeProps> = {
	onApprove: {
		schema:
			prop.function<(payload: CallbackPayload) => Promise<CallbackResult>>(),
	},
	label: { schema: prop.string().optional() },
};

describe("Function prop bridge integration", () => {
	let harness: IframeIntegrationHarness | null = null;

	afterEach(async () => {
		vi.useRealTimers();
		// Restore spies first, so cleanup's own restores are not overwritten.
		vi.restoreAllMocks();
		await harness?.cleanup();
		harness = null;
	});

	it("waits for a consumer callback that runs longer than the messaging timeout", async () => {
		harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const definitions = {
			confirm: prop.function<() => Promise<string>>(),
		};
		const Component = create({
			tag: "integration-slow-callback",
			url: "https://host.example.com/widget",
			props: definitions,
		});
		let calls = 0;
		const instance = Component({
			confirm: () => {
				calls++;
				return new Promise<string>((resolve) => {
					setTimeout(() => resolve("confirmed"), 30_000);
				});
			},
		});
		const rendering = instance.render(container);
		const { hostProps } = await harness.bootstrapIframeHost(
			container,
			definitions,
		);
		await rendering;
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		let settled = false;
		const result = hostProps.confirm().finally(() => {
			settled = true;
		});
		await vi.advanceTimersByTimeAsync(10_001);
		expect(settled).toBe(false);
		await vi.advanceTimersByTimeAsync(20_000);
		await expect(result).resolves.toBe("confirmed");
		expect(calls).toBe(1);
	});

	it.each([
		["undefined", undefined, "Unknown error"],
		["an array", ["bad", "input"], "bad,input"],
		[
			"an object that cannot be converted",
			Object.create(null),
			"Unknown error",
		],
	])(
		"rejects a remote call whose error message is %s",
		async (_kind, message, expected) => {
			harness = createIframeIntegrationHarness();
			const container = document.createElement("div");
			document.body.append(container);
			const definitions = { onSave: prop.function<() => Promise<void>>() };
			const Component = create({
				tag: "integration-non-string-error-message",
				url: "https://host.example.com/widget",
				props: definitions,
			});
			const instance = Component({
				onSave: () =>
					Promise.reject(Object.assign(new Error("replaced"), { message })),
			});
			const rendering = instance.render(container);
			const { hostProps } = await harness.bootstrapIframeHost(
				container,
				definitions,
			);
			await rendering;

			const outcome = await Promise.race([
				hostProps.onSave().then(
					() => "resolved",
					(error: Error) => error.message,
				),
				new Promise((resolve) => setTimeout(() => resolve("pending"), 200)),
			]);
			expect(outcome).toBe(expected);
		},
	);

	it("rejects a pending host export call when the host reconnects", async () => {
		harness = createIframeIntegrationHarness();
		const activeHarness = harness;
		const container = document.createElement("div");
		document.body.append(container);
		const Component = create({
			tag: "integration-reconnect-pending-call",
			url: "https://host.example.com/widget",
			exports: prop.object({
				wait: prop.function<() => Promise<never>>(),
			}),
		});
		const instance = Component();
		const rendering = instance.render(container);
		const { host } = await activeHarness.bootstrapIframeHost(container);
		await rendering;
		await activeHarness.withHostGlobalsAsync(() =>
			host.export({ wait: () => new Promise<never>(() => {}) }),
		);
		const exports = instance.exports;
		if (!exports) throw new Error("Expected host exports");
		const pending = exports.wait();
		await activeHarness.flushMessages();

		// A replaced document stops answering without running host teardown.
		const silenced = vi
			.spyOn(activeHarness.consumerWindow, "postMessage")
			.mockImplementation(() => {});
		activeHarness.withHostGlobals(() => host.destroy());
		silenced.mockRestore();
		const nextHost = activeHarness.bootstrapHost();
		if (!nextHost) throw new Error("Expected host reinitialization");
		await nextHost.ready;
		await expect(pending).rejects.toMatchObject({
			code: "CLOSED",
			message: "Host reconnected before the call completed",
		});
	});

	it("settles an unacknowledged props update through the reconnected host's snapshot, without the ack timeout", async () => {
		harness = createIframeIntegrationHarness();
		const activeHarness = harness;
		const container = document.createElement("div");
		document.body.append(container);
		const definitions = { title: prop.string() };
		const Component = create({
			tag: "integration-reconnect-pending-props",
			url: "https://host.example.com/widget",
			props: definitions,
		});
		const instance = Component({ title: "first" });
		const rendering = instance.render(container);
		const { host } = await activeHarness.bootstrapIframeHost(
			container,
			definitions,
		);
		await rendering;

		// A replaced document stops answering without running host teardown.
		const silenced = vi
			.spyOn(activeHarness.consumerWindow, "postMessage")
			.mockImplementation(() => {});
		const update = instance.updateProps({ title: "second" });
		await activeHarness.flushMessages();
		activeHarness.withHostGlobals(() => host.destroy());
		silenced.mockRestore();
		const nextHost = activeHarness.bootstrapHost(definitions);
		if (!nextHost) throw new Error("Expected host reinitialization");
		// The new session reads the current props instead of waiting 10 seconds.
		await expect(nextHost.ready).resolves.toEqual({ title: "second" });
		await expect(update).resolves.toBeUndefined();
	});

	it("rejects a pending host export call once the host window stops answering", async () => {
		harness = createIframeIntegrationHarness();
		const activeHarness = harness;
		const container = document.createElement("div");
		document.body.append(container);
		const Component = create({
			tag: "integration-unresponsive-host-call",
			url: "https://host.example.com/widget",
			exports: prop.object({
				wait: prop.function<() => Promise<never>>(),
			}),
		});
		const instance = Component();
		const rendering = instance.render(container);
		const { host } = await activeHarness.bootstrapIframeHost(container);
		await rendering;
		await activeHarness.withHostGlobalsAsync(() =>
			host.export({ wait: () => new Promise<never>(() => {}) }),
		);
		const exports = instance.exports;
		if (!exports) throw new Error("Expected host exports");
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		let outcome = "pending";
		const pending = exports.wait().catch((error: Error) => {
			outcome = `${(error as { code?: string }).code}: ${error.message}`;
		});
		await vi.advanceTimersByTimeAsync(10_001);
		// An answered liveness check keeps the call waiting.
		expect(outcome).toBe("pending");

		// The document goes away without teardown, as after a navigation.
		vi.spyOn(activeHarness.consumerWindow, "postMessage").mockImplementation(
			() => {},
		);
		activeHarness.withHostGlobals(() => host.destroy());
		await vi.advanceTimersByTimeAsync(20_001);
		await pending;
		expect(outcome).toBe(
			"CLOSED: The other window stopped responding before the call completed",
		);
	});

	it("rejects running, queued, and later host export calls once the host is destroyed", async () => {
		harness = createIframeIntegrationHarness();
		const activeHarness = harness;
		const container = document.createElement("div");
		document.body.append(container);
		const Component = create({
			tag: "integration-destroy-pending-calls",
			url: "https://host.example.com/widget",
			exports: prop.object({
				wait: prop.function<() => Promise<string>>(),
			}),
		});
		const instance = Component();
		const rendering = instance.render(container);
		const { host } = await activeHarness.bootstrapIframeHost(container);
		await rendering;
		await activeHarness.withHostGlobalsAsync(() =>
			host.export({ wait: () => new Promise<string>(() => {}) }),
		);
		const exports = instance.exports;
		if (!exports) throw new Error("Expected host exports");
		const settled = (promise: Promise<unknown>) =>
			promise.then(
				() => "resolved",
				(error: Error) => error.message,
			);
		const running = settled(exports.wait());
		await activeHarness.flushMessages();
		// Posted but not yet dispatched when the host tears down.
		const queued = settled(exports.wait());

		activeHarness.withHostGlobals(() => host.destroy());
		await activeHarness.flushMessages();
		const destroyed = "Host was destroyed before the call completed";
		await expect(running).resolves.toBe(destroyed);
		await expect(queued).resolves.toBe(destroyed);
		await expect(settled(exports.wait())).resolves.toBe(destroyed);

		// A new host session accepts calls again.
		const nextHost = activeHarness.bootstrapHost();
		if (!nextHost) throw new Error("Expected host reinitialization");
		await nextHost.ready;
		await activeHarness.withHostGlobalsAsync(() =>
			nextHost.export({ wait: async () => "next" }),
		);
		await expect(instance.exports?.wait()).resolves.toBe("next");
	});

	it("enforces callback capacity atomically across updates", async () => {
		harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const definitions = {
			callbacks: prop.record(prop.function<() => number>()),
		};
		const Component = create({
			tag: "integration-callback-capacity",
			url: "https://host.example.com/widget",
			props: definitions,
		});
		const callbacks = Object.fromEntries(
			Array.from({ length: 500 }, (_, index) => [`c${index}`, () => index]),
		);
		const instance = Component({ callbacks });
		const rendering = instance.render(container);
		const { hostProps } = await harness.bootstrapIframeHost(
			container,
			definitions,
		);
		await rendering;
		const cached = hostProps.callbacks.c0;
		if (!cached) throw new Error("Missing initial callback");
		await expect(cached()).resolves.toBe(0);
		await expect(hostProps.callbacks.c499?.()).resolves.toBe(499);
		const oversized = Object.fromEntries(
			Array.from({ length: 501 }, (_, index) => [
				`c${index}`,
				() => index + 1000,
			]),
		);
		const rejected = instance.updateProps({ callbacks: oversized });
		const replacement = Object.fromEntries(
			Array.from({ length: 500 }, (_, index) => [
				`c${index}`,
				() => index + 500,
			]),
		);
		const recovered = instance.updateProps({ callbacks: replacement });
		await expect(rejected).rejects.toMatchObject({
			code: "CAPACITY",
			message: expect.stringContaining("500 distinct callback limit"),
		});
		await recovered;
		await expect(hostProps.callbacks.c0?.()).resolves.toBe(500);
		await expect(hostProps.callbacks.c499?.()).resolves.toBe(999);
		await expect(cached()).rejects.toThrow(
			forgeFrameError("CLOSED", "not found"),
		);
	});

	it("recovers callback capacity after final props message encoding fails", async () => {
		harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const definitions = {
			callbacks: prop.record(prop.function<() => number>()),
			metadata: prop.any().optional(),
		};
		const Component = create({
			tag: "integration-props-message-encoding",
			url: "https://host.example.com/widget",
			props: definitions,
		});
		const callbacks = Object.fromEntries(
			Array.from({ length: 500 }, (_, index) => [`c${index}`, () => index]),
		);
		const instance = Component({ callbacks });
		const rendering = instance.render(container);
		const { hostProps } = await harness.bootstrapIframeHost(
			container,
			definitions,
		);
		await rendering;
		const previous = hostProps.callbacks;
		const replacement = Object.fromEntries(
			Array.from({ length: 500 }, (_, index) => [
				`c${index}`,
				() => index + 500,
			]),
		);

		await expect(
			instance.updateProps({ callbacks: replacement, metadata: 1n }),
		).rejects.toMatchObject({
			code: "VALIDATION",
			message: expect.stringMatching(/BigInt/),
		});
		expect(hostProps.callbacks).toBe(previous);
		await expect(previous.c0?.()).resolves.toBe(0);
		await expect(previous.c499?.()).resolves.toBe(499);
		await instance.updateProps({
			callbacks: { fresh: () => 1001 },
			metadata: undefined,
		});
		await expect(hostProps.callbacks.fresh?.()).resolves.toBe(1001);
		await expect(previous.c0?.()).rejects.toThrow(
			forgeFrameError("CLOSED", "not found"),
		);
	});

	it.each(["null-prototype", "throwing-coercion"] as const)(
		"returns an immediate error for %s throws from callbacks and exports",
		async (kind) => {
			harness = createIframeIntegrationHarness();
			const thrown: unknown =
				kind === "null-prototype"
					? Object.create(null)
					: {
							[Symbol.toPrimitive]() {
								throw new Error("coercion failed");
							},
						};
			let shouldThrow = true;
			const run = () => {
				if (shouldThrow) throw thrown;
				return 42;
			};
			const definitions = { run: prop.function<typeof run>() };
			const Component = create({
				tag: "integration-uncoercible-callback",
				url: "https://host.example.com/widget",
				props: definitions,
				exports: prop.object(definitions),
			});
			const container = document.createElement("div");
			document.body.append(container);
			const instance = Component({ run });
			const rendering = instance.render(container);
			const { host, hostProps } = await harness.bootstrapIframeHost(
				container,
				definitions,
			);
			await rendering;
			await expect(hostProps.run()).rejects.toThrow("Unknown error");
			await host.export({ run });
			const exported = instance.exports;
			if (!exported) throw new Error("Missing exported callback");
			await expect(exported.run()).rejects.toThrow("Unknown error");
			shouldThrow = false;
			await expect(hostProps.run()).resolves.toBe(42);
			await expect(exported.run()).resolves.toBe(42);
		},
	);

	it("delivers an omitted callback default without invoking the callback during normalization", async () => {
		harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const callback = vi.fn(() => 42);
		const definitions = {
			callback: prop.function<() => number>().default(() => callback),
		};
		const Component = create({
			tag: "integration-callback-default",
			url: "https://host.example.com/widget",
			props: definitions,
		});
		const instance = Component({});
		const rendering = instance.render(container);
		const { hostProps } = await harness.bootstrapIframeHost(
			container,
			definitions,
		);
		await rendering;
		expect(callback).not.toHaveBeenCalled();
		await expect(hostProps.callback()).resolves.toBe(42);
		expect(callback).toHaveBeenCalledOnce();
	});

	it("preserves installed callbacks after a dropped acknowledgement and recovers a full pool", async () => {
		harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const definitions = {
			callbacks: prop.record(prop.function<() => number>()),
		};
		const Component = create({
			tag: "integration-dropped-callback-ack",
			url: "https://host.example.com/widget",
			props: definitions,
		});
		const callbacks = Object.fromEntries(
			Array.from({ length: 500 }, (_, index) => [`c${index}`, () => index]),
		);
		const instance = Component({ callbacks });
		const rendering = instance.render(container);
		const { hostProps } = await harness.bootstrapIframeHost(
			container,
			definitions,
		);
		await rendering;
		const cached = hostProps.callbacks.c0;
		if (!cached) throw new Error("Missing initial callback");
		const forward = harness.consumerWindow.postMessage.bind(
			harness.consumerWindow,
		);
		const post = vi
			.spyOn(harness.consumerWindow, "postMessage")
			.mockImplementation((data, origin) => {
				const message = deserializeMessage(data);
				if (message?.type === "response") return;
				forward(data, origin);
			});
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		const replacement = Object.fromEntries(
			Array.from({ length: 500 }, (_, index) => [
				`c${index}`,
				() => index + 500,
			]),
		);
		const failed = expect(
			instance.updateProps({ callbacks: replacement }),
		).rejects.toThrow(forgeFrameError("CLOSED", "timed out"));
		await vi.advanceTimersByTimeAsync(10001);
		await failed;
		await expect(cached()).resolves.toBe(0);
		await expect(hostProps.callbacks.c0?.()).resolves.toBe(500);
		await expect(
			instance.updateProps({ callbacks: { fresh: () => 1001 } }),
		).rejects.toMatchObject({
			code: "CAPACITY",
			message: expect.stringContaining("recovery pool is full"),
		});
		await expect(hostProps.callbacks.c499?.()).resolves.toBe(999);
		post.mockRestore();
		await instance.updateProps({ callbacks: replacement });
		await expect(hostProps.callbacks.c0?.()).resolves.toBe(500);
		await expect(cached()).rejects.toThrow(
			forgeFrameError("CLOSED", "not found"),
		);
		await instance.updateProps({ callbacks: { fresh: () => 1001 } });
		await expect(hostProps.callbacks.fresh?.()).resolves.toBe(1001);
	});

	it("retires replaced callbacks after acknowledged updates", async () => {
		harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const definitions = {
			config: prop.object({ run: prop.function<() => string>() }),
		};
		const Component = create({
			tag: "integration-replaced-callback",
			url: "https://host.example.com/widget",
			props: definitions,
		});
		const original = vi.fn(() => "original");
		const instance = Component({ config: { run: original } });
		const rendering = instance.render(container);
		const { hostProps } = await harness.bootstrapIframeHost(
			container,
			definitions,
		);
		await rendering;
		const cached = hostProps.config.run;
		await expect(cached()).resolves.toBe("original");
		await instance.updateProps({ config: { run: () => "replacement" } });
		await expect(hostProps.config.run()).resolves.toBe("replacement");
		await expect(cached()).rejects.toThrow(
			forgeFrameError("CLOSED", /Function with id ".+" not found/),
		);
		expect(original).toHaveBeenCalledOnce();
	});

	it("bridges nested callbacks and Dates across bootstrap and updates", async () => {
		harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.appendChild(container);
		const definitions = {
			config: prop.object({
				onComplete: prop.function<() => number>(),
				list: prop.array(prop.function<() => number>()),
				date: prop.date(),
			}),
			label: prop.string().optional(),
		};
		const Component = create({
			tag: "integration-nested-callback",
			url: "https://host.example.com/widget",
			props: definitions,
		});
		const date = new Date("2026-01-02T03:04:05.678Z");
		const instance = Component({
			config: { onComplete: () => 42, list: [() => 7], date },
		});
		const rendering = instance.render(container);
		const { hostProps } = await harness.bootstrapIframeHost(
			container,
			definitions,
		);
		await rendering;
		await expect(hostProps.config.onComplete()).resolves.toBe(42);
		await expect(hostProps.config.list[0]?.()).resolves.toBe(7);
		expect(hostProps.config.date).toEqual(date);
		const cached = hostProps.config.onComplete;
		await instance.updateProps({ label: "unrelated" });
		await expect(cached()).resolves.toBe(42);
		await expect(
			instance.updateProps({
				config: {
					onComplete: () => 99,
					list: [],
					date: new Date(Number.NaN),
				},
			}),
		).rejects.toThrow(forgeFrameError("VALIDATION"));
		await expect(cached()).resolves.toBe(42);
		await instance.updateProps({
			config: { onComplete: () => 84, list: [() => 14], date },
		});
		await expect(hostProps.config.onComplete()).resolves.toBe(84);
		await expect(hostProps.config.list[0]?.()).resolves.toBe(14);
		expect(hostProps.config.date).toEqual(date);
	});

	it("retains live callbacks after failed encoding and recovers", async () => {
		harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.appendChild(container);
		const definitions = {
			config: prop.any<{ onComplete: () => number; failure?: object }>(),
		};
		const Component = create({
			tag: "integration-encoding-recovery",
			url: "https://host.example.com/widget",
			props: definitions,
		});
		const instance = Component({ config: { onComplete: () => 42 } });
		const rendering = instance.render(container);
		const { hostProps } = await harness.bootstrapIframeHost(
			container,
			definitions,
		);
		await rendering;
		const cached = hostProps.config.onComplete;
		class FailingValue {
			toJSON() {
				throw new Error("encoding failed");
			}
		}
		await expect(
			instance.updateProps({
				config: { onComplete: () => 99, failure: new FailingValue() },
			}),
		).rejects.toThrow("encoding failed");
		await expect(cached()).resolves.toBe(42);
		await expect(hostProps.config.onComplete()).resolves.toBe(42);
		await instance.updateProps({ config: { onComplete: () => 84 } });
		await expect(hostProps.config.onComplete()).resolves.toBe(84);
	});

	it("should report unserializable callback results without waiting for a message timeout", async () => {
		harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.appendChild(container);
		const definitions = { getResult: prop.function<() => unknown>() };
		const Component = create({
			tag: "integration-unserializable-callback-result",
			url: "https://host.example.com/widget",
			props: definitions,
		});
		const cyclic: Record<string, unknown> = {};
		cyclic.self = cyclic;
		let result: unknown = cyclic;
		const instance = Component({ getResult: () => result });
		const rendering = instance.render(container);
		const { hostProps } = await harness.bootstrapIframeHost(
			container,
			definitions,
		);
		await rendering;

		// The encoder's reason crosses the wire in the message.
		await expect(hostProps.getResult()).rejects.toMatchObject({
			code: "VALIDATION",
			message: expect.stringMatching(
				/^Could not serialize response for "[^"]+": .*circular/i,
			),
		});
		result = 42;
		await expect(hostProps.getResult()).resolves.toBe(42);
	});

	it("should propagate async callback results and thrown errors across the bridge", async () => {
		harness = createIframeIntegrationHarness();

		const container = document.createElement("div");
		document.body.appendChild(container);

		const CallbackComponent = create({
			tag: "integration-function-prop-bridge-component",
			url: "https://host.example.com/widget",
			props: CALLBACK_PROP_DEFINITIONS,
		});

		let shouldThrow = false;
		const onApprove = vi.fn(
			async (payload: CallbackPayload): Promise<CallbackResult> => {
				if (shouldThrow) {
					throw new Error("consumer callback failed");
				}

				return {
					approved: true,
					receipt: `${payload.orderId}:${payload.amount}`,
				};
			},
		);

		const instance = CallbackComponent({ onApprove });

		const renderPromise = instance.render(container);
		const { hostProps } = await harness.bootstrapIframeHost(
			container,
			CALLBACK_PROP_DEFINITIONS,
		);

		await expect(renderPromise).resolves.toBeUndefined();

		const firstPayload: CallbackPayload = { orderId: "order-1", amount: 49 };
		await expect(hostProps.onApprove(firstPayload)).resolves.toEqual({
			approved: true,
			receipt: "order-1:49",
		});
		expect(onApprove).toHaveBeenNthCalledWith(1, firstPayload);

		const cachedOnApprove = hostProps.onApprove;
		await instance.updateProps({ label: "unrelated update" });
		await expect(
			cachedOnApprove({ orderId: "order-cached", amount: 5 }),
		).resolves.toEqual({ approved: true, receipt: "order-cached:5" });

		shouldThrow = true;
		const secondPayload: CallbackPayload = { orderId: "order-2", amount: 17 };
		await expect(hostProps.onApprove(secondPayload)).rejects.toThrow(
			"consumer callback failed",
		);
		expect(onApprove).toHaveBeenNthCalledWith(3, secondPayload);
	});
});
