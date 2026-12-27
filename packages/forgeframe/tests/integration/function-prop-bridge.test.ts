/**
 * Integration tests for consumer-to-host function prop bridging.
 *
 * Verifies host-side invocation of a consumer callback through the real window
 * bridge, including async results and thrown errors.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { deserializeMessage } from "@/communication/protocol";
import { create, prop } from "@/index";
import type {
	CheckedPropsDefinition,
	InferablePropsDefinition,
	InferPropsInput,
	PropsDefinition,
} from "@/types";
import { forgeFrameError } from "../forgeframe-error";
import { createIframeIntegrationHarness } from "./helpers";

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
};

const CALLBACK_PROP_DEFINITIONS: PropsDefinition<CallbackBridgeProps> = {
	onApprove: {
		schema:
			prop.function<(payload: CallbackPayload) => Promise<CallbackResult>>(),
	},
};

const HOST_URL = "https://host.example.com/widget";

/** Renders a component with these props and waits for its host. */
async function renderWithHost<const D extends InferablePropsDefinition>(
	tag: string,
	definitions: D,
	input: InferPropsInput<D>,
) {
	const harness = createIframeIntegrationHarness();
	const instance = create<D>({
		tag,
		url: HOST_URL,
		props: definitions as D & CheckedPropsDefinition<D>,
	})(input);
	const { hostProps } = await harness.renderHost(instance, definitions);
	return { harness, instance, hostProps };
}

/** Renders a component whose host exports a `wait()` that never settles. */
async function renderPendingExport(tag: string) {
	const harness = createIframeIntegrationHarness();
	const instance = create({
		tag,
		url: HOST_URL,
		exports: prop.object({ wait: prop.function<() => Promise<string>>() }),
	})();
	const { host } = await harness.renderHost(instance);
	await harness.withHostGlobalsAsync(() =>
		host.export({ wait: () => new Promise<string>(() => {}) }),
	);
	const { exports } = instance;
	if (!exports) throw new Error("Expected host exports");
	return { harness, instance, host, exports };
}

/** Callbacks `c0`, `c1`, … where `c<n>` returns `n + offset`. */
function numberedCallbacks(count: number, offset = 0) {
	return Object.fromEntries(
		Array.from({ length: count }, (_, index) => [
			`c${index}`,
			() => index + offset,
		]),
	);
}

describe("Function prop bridge integration", () => {
	afterEach(() => {
		vi.useRealTimers();
		// Restore spies first, so cleanup's own restores are not overwritten.
		vi.restoreAllMocks();
	});

	it("waits for a consumer callback that runs longer than the messaging timeout", async () => {
		const definitions = {
			confirm: prop.function<() => Promise<string>>(),
		};
		let calls = 0;
		const { hostProps } = await renderWithHost(
			"integration-slow-callback",
			definitions,
			{
				confirm: () => {
					calls++;
					return new Promise<string>((resolve) => {
						setTimeout(() => resolve("confirmed"), 30_000);
					});
				},
			},
		);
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
			const definitions = { onSave: prop.function<() => Promise<void>>() };
			const { hostProps } = await renderWithHost(
				"integration-non-string-error-message",
				definitions,
				{
					onSave: () =>
						Promise.reject(Object.assign(new Error("replaced"), { message })),
				},
			);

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
		const { harness, host, exports } = await renderPendingExport(
			"integration-reconnect-pending-call",
		);
		const pending = exports.wait();
		await harness.flushMessages();

		// A replaced document stops answering without running host teardown.
		const silenced = vi
			.spyOn(harness.consumerWindow, "postMessage")
			.mockImplementation(() => {});
		harness.withHostGlobals(() => host.destroy());
		silenced.mockRestore();
		const nextHost = harness.bootstrapHost();
		if (!nextHost) throw new Error("Expected host reinitialization");
		await nextHost.ready;
		await expect(pending).rejects.toMatchObject({
			code: "CLOSED",
			message: "Host reconnected before the call completed",
		});
	});

	it("settles an unacknowledged props update through the reconnected host's snapshot, without the ack timeout", async () => {
		const harness = createIframeIntegrationHarness();
		const definitions = { title: prop.string() };
		const Component = create({
			tag: "integration-reconnect-pending-props",
			url: HOST_URL,
			props: definitions,
		});
		const instance = Component({ title: "first" });
		const { host } = await harness.renderHost(instance, definitions);

		// A replaced document stops answering without running host teardown.
		const silenced = vi
			.spyOn(harness.consumerWindow, "postMessage")
			.mockImplementation(() => {});
		const update = instance.updateProps({ title: "second" });
		await harness.flushMessages();
		harness.withHostGlobals(() => host.destroy());
		silenced.mockRestore();
		const nextHost = harness.bootstrapHost(definitions);
		if (!nextHost) throw new Error("Expected host reinitialization");
		// The new session reads the current props instead of waiting 10 seconds.
		await expect(nextHost.ready).resolves.toEqual({ title: "second" });
		await expect(update).resolves.toBeUndefined();
	});

	it("rejects a pending host export call once the host window stops answering", async () => {
		const { harness, host, exports } = await renderPendingExport(
			"integration-unresponsive-host-call",
		);
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		let outcome = "pending";
		const pending = exports.wait().catch((error: Error) => {
			outcome = `${(error as { code?: string }).code}: ${error.message}`;
		});
		await vi.advanceTimersByTimeAsync(10_001);
		// An answered liveness check keeps the call waiting.
		expect(outcome).toBe("pending");

		// The document goes away without teardown, as after a navigation.
		vi.spyOn(harness.consumerWindow, "postMessage").mockImplementation(
			() => {},
		);
		harness.withHostGlobals(() => host.destroy());
		await vi.advanceTimersByTimeAsync(20_001);
		await pending;
		expect(outcome).toBe(
			"CLOSED: The other window stopped responding before the call completed",
		);
	});

	it("rejects running, queued, and later host export calls once the host is destroyed", async () => {
		const { harness, instance, host, exports } = await renderPendingExport(
			"integration-destroy-pending-calls",
		);
		const settled = (promise: Promise<unknown>) =>
			promise.then(
				() => "resolved",
				(error: Error) => error.message,
			);
		const running = settled(exports.wait());
		await harness.flushMessages();
		// Posted but not yet dispatched when the host tears down.
		const queued = settled(exports.wait());

		harness.withHostGlobals(() => host.destroy());
		await harness.flushMessages();
		const destroyed = "Host was destroyed before the call completed";
		await expect(running).resolves.toBe(destroyed);
		await expect(queued).resolves.toBe(destroyed);
		await expect(settled(exports.wait())).resolves.toBe(destroyed);

		// A new host session accepts calls again.
		const nextHost = harness.bootstrapHost();
		if (!nextHost) throw new Error("Expected host reinitialization");
		await nextHost.ready;
		await harness.withHostGlobalsAsync(() =>
			nextHost.export({ wait: async () => "next" }),
		);
		await expect(instance.exports?.wait()).resolves.toBe("next");
	});

	it("enforces callback capacity atomically across updates", async () => {
		const definitions = {
			callbacks: prop.record(prop.function<() => number>()),
		};
		const { instance, hostProps } = await renderWithHost(
			"integration-callback-capacity",
			definitions,
			{ callbacks: numberedCallbacks(500) },
		);
		const cached = hostProps.callbacks.c0;
		if (!cached) throw new Error("Missing initial callback");
		await expect(cached()).resolves.toBe(0);
		await expect(hostProps.callbacks.c499?.()).resolves.toBe(499);
		const oversized = numberedCallbacks(501, 1000);
		const rejected = instance.updateProps({ callbacks: oversized });
		const replacement = numberedCallbacks(500, 500);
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
		const definitions = {
			callbacks: prop.record(prop.function<() => number>()),
			metadata: prop.any().optional(),
		};
		const { instance, hostProps } = await renderWithHost(
			"integration-props-message-encoding",
			definitions,
			{ callbacks: numberedCallbacks(500) },
		);
		const previous = hostProps.callbacks;
		const replacement = numberedCallbacks(500, 500);

		await expect(
			instance.updateProps({ callbacks: replacement, metadata: 1n }),
		).rejects.toMatchObject({
			code: "VALIDATION",
			message: expect.stringMatching(/BigInt/),
		});
		const metadata = {
			toJSON() {
				throw new Error("encoding failed");
			},
		};
		await expect(
			instance.updateProps({ callbacks: replacement, metadata }),
		).rejects.toThrow("encoding failed");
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

	it("returns an immediate error for uncoercible throws from callbacks and exports", async () => {
		const harness = createIframeIntegrationHarness();
		const thrown: unknown = Object.create(null);
		let shouldThrow = true;
		const run = () => {
			if (shouldThrow) throw thrown;
			return 42;
		};
		const definitions = { run: prop.function<typeof run>() };
		const Component = create({
			tag: "integration-uncoercible-callback",
			url: HOST_URL,
			props: definitions,
			exports: prop.object(definitions),
		});
		const instance = Component({ run });
		const { host, hostProps } = await harness.renderHost(instance, definitions);
		await expect(hostProps.run()).rejects.toThrow("Unknown error");
		await host.export({ run });
		const exported = instance.exports;
		if (!exported) throw new Error("Missing exported callback");
		await expect(exported.run()).rejects.toThrow("Unknown error");
		shouldThrow = false;
		await expect(hostProps.run()).resolves.toBe(42);
		await expect(exported.run()).resolves.toBe(42);
	});

	it("preserves installed callbacks after a dropped acknowledgement and recovers a full pool", async () => {
		const definitions = {
			callbacks: prop.record(prop.function<() => number>()),
		};
		const { harness, instance, hostProps } = await renderWithHost(
			"integration-dropped-callback-ack",
			definitions,
			{ callbacks: numberedCallbacks(500) },
		);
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
		const replacement = numberedCallbacks(500, 500);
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

	it("bridges nested callbacks and Dates across bootstrap and updates", async () => {
		const definitions = {
			config: prop.object({
				onComplete: prop.function<() => number>(),
				list: prop.array(prop.function<() => number>()),
				date: prop.date(),
			}),
			label: prop.string().optional(),
		};
		const date = new Date("2026-01-02T03:04:05.678Z");
		const { instance, hostProps } = await renderWithHost(
			"integration-nested-callback",
			definitions,
			{
				config: { onComplete: () => 42, list: [() => 7], date },
			},
		);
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

	it("should report unserializable callback results without waiting for a message timeout", async () => {
		const definitions = { getResult: prop.function<() => unknown>() };
		const cyclic: Record<string, unknown> = {};
		cyclic.self = cyclic;
		let result: unknown = cyclic;
		const { hostProps } = await renderWithHost(
			"integration-unserializable-callback-result",
			definitions,
			{ getResult: () => result },
		);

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
		const onApprove = vi.fn(
			async (payload: CallbackPayload): Promise<CallbackResult> => {
				return {
					approved: true,
					receipt: `${payload.orderId}:${payload.amount}`,
				};
			},
		);

		const { hostProps } = await renderWithHost(
			"integration-function-prop-bridge-component",
			CALLBACK_PROP_DEFINITIONS,
			{ onApprove },
		);

		const firstPayload: CallbackPayload = { orderId: "order-1", amount: 49 };
		await expect(hostProps.onApprove(firstPayload)).resolves.toEqual({
			approved: true,
			receipt: "order-1:49",
		});
		expect(onApprove).toHaveBeenNthCalledWith(1, firstPayload);
	});
});
