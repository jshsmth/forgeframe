/**
 * Integration tests covering the iframe INIT handshake.
 *
 * Exercises bootstrap, host teardown and retry, and prop updates requested
 * during render, across separate consumer and host windows.
 */
import { describe, expect, it, vi } from "vitest";
import { deserializeMessage } from "@/communication/protocol";
import { getHost } from "@/core/host/bootstrap";
import { create, prop, VERSION } from "@/index";
import type { ComponentBaseOptions, ComponentUrlOptions } from "@/types";
import { forgeFrameError } from "../forgeframe-error";
import {
	createIframeIntegrationHarness,
	type IframeIntegrationHarness,
} from "./helpers";

describe("Consumer/host handshake integration", () => {
	it("bootstraps with props only and resolves ready to the consumer's props", async () => {
		const harness = createIframeIntegrationHarness();
		const definitions = { amount: prop.number() };
		const Component = create({
			tag: "bootstrap-props-only",
			url: "https://host.example.com/widget",
			props: definitions,
		});
		const instance = Component({ amount: 1 });
		const posted = vi.spyOn(harness.hostWindow, "postMessage");
		const { hostProps } = await harness.renderHost(instance, definitions);

		const bootstrapResponses = posted.mock.calls
			.map(([data]) => deserializeMessage(data))
			.filter(
				(message) =>
					message?.type === "response" &&
					typeof message.data === "object" &&
					message.data !== null &&
					"props" in message.data,
			);
		expect(bootstrapResponses).toHaveLength(1);
		expect(bootstrapResponses[0]?.data).toEqual({
			props: { amount: 1 },
			version: VERSION,
			features: [],
		});
		expect(Object.hasOwn(hostProps, "children")).toBe(false);
		expect(hostProps).toEqual({ amount: 1 });

		await instance.updateProps({ amount: 2 });
		expect(hostProps).toEqual({ amount: 2 });
	});

	it("initializes a fresh host after public teardown and clears stale host props", async () => {
		const harness = createIframeIntegrationHarness();
		const definitions = { title: prop.string() };
		const Component = create({
			tag: "host-public-teardown",
			url: "https://host.example.com/widget",
			props: definitions,
		});
		const instance = Component({ title: "initial" });
		const { container, host } = await harness.renderHost(instance, definitions);
		harness.withHostGlobals(() => host.destroy());
		expect(getHost()).toBeNull();
		await expect(host.hide()).rejects.toThrow(
			forgeFrameError("CLOSED", "Messenger has been destroyed"),
		);
		const nextHost = harness.bootstrapHost(definitions);
		if (!nextHost) throw new Error("Expected host reinitialization");
		expect(nextHost).not.toBe(host);
		expect(await nextHost.ready).not.toBe(await host.ready);
		// Destroying the stale host again leaves its replacement working.
		harness.withHostGlobals(() => host.destroy());
		expect(getHost()).not.toBeNull();
		expect(Object.hasOwn(harness.hostWindow, "hostProps")).toBe(false);
		await expect(
			instance.updateProps({ title: "updated" }),
		).resolves.toBeUndefined();
		expect((await nextHost.ready).title).toBe("updated");
		await expect(nextHost.hide()).resolves.toBeUndefined();
		expect(container.querySelector("iframe")?.style.display).toBe("none");
	});

	it("accepts a same-page host retry after reporting the failed validation", async () => {
		const harness = createIframeIntegrationHarness();
		const Component = create({
			tag: "host-bootstrap-validation-retry",
			url: "https://host.example.com/widget",
			props: { amount: prop.number() },
		});
		const container = document.createElement("div");
		document.body.append(container);
		const instance = Component({ amount: 5 });
		const errors = vi.fn();
		instance.event.on("error", errors);
		vi.spyOn(console, "error").mockImplementation(() => {});
		const rendering = instance.render(container);
		harness.attachHostToIframe(await harness.waitForIframe(container));

		const failed = harness.bootstrapHost({ amount: prop.string() });
		await expect(failed?.ready).rejects.toThrow(
			forgeFrameError("VALIDATION", "Expected string, got number"),
		);
		// The failed start released the host before this handler ran.
		expect(getHost()).toBeNull();
		await harness.flushMessages();
		const retried = harness.bootstrapHost({ amount: prop.number() });
		if (!retried) throw new Error("Expected the retried host");
		await retried.ready;
		await expect(rendering).resolves.toBeUndefined();
		expect((await retried.ready).amount).toBe(5);
		// A recovered handshake reports no failure.
		expect(errors).not.toHaveBeenCalled();
	});

	it("rejects oversized bootstrap metadata before installing a host and accepts a valid retry", async () => {
		const harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const Component = create({
			tag: "oversized-bootstrap-admission",
			url: "https://host.example.com/widget",
			props: { title: prop.string() },
		});
		const instance = Component({ title: "safe" });
		const render = instance.render(container);
		// Cleanup may cancel this render if an admission assertion fails.
		void render.catch(() => {});
		const iframe = await harness.waitForIframe(container);
		harness.attachHostToIframe(iframe);
		const validName = harness.hostWindow.name;
		const prefix = "__forgeframe__";
		const metadata = JSON.parse(
			decodeURIComponent(atob(validName.slice(prefix.length))),
		);
		harness.hostWindow.name =
			prefix +
			btoa(
				encodeURIComponent(
					JSON.stringify({ ...metadata, padding: "x".repeat(32 * 1024) }),
				),
			);
		vi.spyOn(console, "error").mockImplementation(() => {});
		expect(harness.bootstrapHost({ title: prop.string() })).toBeNull();
		expect(getHost()).toBeNull();
		harness.hostWindow.name = validName;
		const host = harness.bootstrapHost({
			title: prop.string(),
		});
		if (!host)
			throw new Error("Expected the valid retry to initialize the host");
		await host.ready;
		await expect(render).resolves.toBeUndefined();
		expect((await host.ready).title).toBe("safe");
		expect(container.querySelector("iframe")).toBe(iframe);
	});
});

describe("Prop updates requested during render", () => {
	let harness: IframeIntegrationHarness;
	type Props = { amount: number };
	const definitions = { amount: prop.number() };

	/** Starts a host on the rendered iframe, recording every notification. */
	async function startRecordingHost(
		container: ParentNode,
		options?: { autoInit?: boolean },
	) {
		const iframe = await harness.waitForIframe(container);
		harness.attachHostToIframe(iframe);
		const host = harness.bootstrapHost(definitions, options);
		if (!host) throw new Error("Expected a host");
		const notifications: unknown[] = [];
		host.onProps((props) => notifications.push(props.amount));
		return { host, notifications };
	}

	function setup(
		options: Partial<ComponentBaseOptions<Props>> &
			(
				| Partial<Extract<ComponentUrlOptions<Props>, { url: string }>>
				| Extract<ComponentUrlOptions<Props>, { url: (props: Props) => string }>
			) = {},
	) {
		harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const Component = create({
			tag: `render-hold-${Math.random().toString(36).slice(2)}`,
			url: "https://host.example.com/widget",
			props: definitions,
			...options,
		});
		return { Component, container };
	}

	it("delivers updates requested right after render() in call order, after the initial snapshot", async () => {
		const { Component, container } = setup();
		const instance = Component({ amount: 1 });
		const order: string[] = [];
		instance.event.on("rendered", () => {
			order.push("rendered");
		});
		instance.event.on("props", (props) => {
			order.push(`props ${props.amount}`);
		});

		const rendering = instance.render(container);
		const second = instance.updateProps({ amount: 2 });
		const third = instance.updateProps({ amount: 3 });
		const { host, notifications } = await startRecordingHost(container);
		const ready = await host.ready;
		expect(ready.amount).toBe(1);

		await rendering;
		await second;
		expect((await host.ready).amount).toBeGreaterThanOrEqual(2);
		await third;
		expect((await host.ready).amount).toBe(3);
		expect(notifications).toEqual([1, 2, 3]);
		expect(order).toEqual(["rendered", "props 2", "props 3"]);
	});

	it("queues updates from a render listener, a url function and the component validate", async () => {
		const updates: Promise<void>[] = [];
		let instance: ReturnType<ReturnType<typeof create>> | undefined;
		const queued = new Set<number>();
		const queueOnce = (amount: number) => {
			if (!instance || queued.has(amount)) return;
			queued.add(amount);
			updates.push(instance.updateProps({ amount }));
		};
		let rendering = false;
		const { Component, container } = setup({
			url: () => {
				if (rendering) queueOnce(3);
				return "https://host.example.com/widget";
			},
			hostOrigins: "https://host.example.com",
			validate: () => {
				if (rendering) queueOnce(2);
			},
		});
		instance = Component({ amount: 1 });
		instance.event.once("render", () => queueOnce(4));
		rendering = true;

		const render = instance.render(container);
		const { host, notifications } = await startRecordingHost(container);
		expect((await host.ready).amount).toBe(1);
		await render;
		await Promise.all(updates);
		expect(notifications).toEqual([1, 2, 3, 4]);
		expect((await host.ready).amount).toBe(4);
	});

	it("rejects an invalid queued update on its own after the render", async () => {
		const { Component, container } = setup();
		const instance = Component({ amount: 1 });
		const rendering = instance.render(container);
		// @ts-expect-error JavaScript callers can pass a value of the wrong type.
		const invalid = instance.updateProps({ amount: "two" });
		const valid = instance.updateProps({ amount: 3 });
		const { host, notifications } = await startRecordingHost(container);
		await expect(rendering).resolves.toBeUndefined();
		await expect(invalid).rejects.toThrow(
			forgeFrameError("VALIDATION", "Validation failed: amount"),
		);
		await valid;
		expect((await host.ready).amount).toBe(3);
		expect(notifications).toEqual([1, 3]);
	});

	it("rejects a queued update that changes the URL origin", async () => {
		const { Component, container } = setup({
			url: (props) =>
				props.amount === 2
					? "https://other.example.com/widget"
					: "https://host.example.com/widget",
			hostOrigins: ["https://host.example.com", "https://other.example.com"],
		});
		const instance = Component({ amount: 1 });
		const rendering = instance.render(container);
		const moved = instance.updateProps({ amount: 2 });
		const { host } = await startRecordingHost(container);
		await rendering;
		await expect(moved).rejects.toThrow(
			forgeFrameError(
				"ORIGIN_REJECTED",
				"Cannot change component URL origin after render",
			),
		);
		expect((await host.ready).amount).toBe(1);
	});

	it("rejects queued updates with the closed error when the handshake times out", async () => {
		const validate = vi.fn();
		const { Component, container } = setup({ initTimeout: 20, validate });
		const instance = Component({ amount: 1 });
		const rendering = instance.render(container);
		const queued = instance.updateProps({ amount: 2 });
		const queuedFailure = queued.catch((error: unknown) => error);
		const renderFailure = await rendering.catch((error: unknown) => error);
		expect(renderFailure).toEqual(forgeFrameError("INIT_TIMEOUT"));
		// The held update names the render failure, so callers can tell it apart.
		const queuedError = await queuedFailure;
		expect(queuedError).toEqual(
			forgeFrameError(
				"CLOSED",
				"Cannot update props after the component has closed",
			),
		);
		expect((queuedError as Error).cause).toBe(renderFailure);
		expect(validate).toHaveBeenCalledTimes(1);
	});

	it("names close()'s own cancellation as the cause of updates held by an interrupted render", async () => {
		const { Component, container } = setup();
		const instance = Component({ amount: 1 });
		const rendering = instance.render(container);
		const renderFailure = rendering.catch((error: unknown) => error);
		const queuedFailure = instance
			.updateProps({ amount: 2 })
			.catch((error: unknown) => error);
		await instance.close();
		const cancellation = await renderFailure;
		expect(cancellation).toEqual(forgeFrameError("CANCELLED"));
		const queued = await queuedFailure;
		expect(queued).toEqual(forgeFrameError("CLOSED"));
		// The same error object render() rejected with, not an equal copy.
		expect((queued as Error).cause).toBe(cancellation);
	});

	it("joins the in-progress render for the same arguments and rejects different ones", async () => {
		const { Component, container } = setup();
		const instance = Component({ amount: 1 });
		const rendering = instance.render(container);
		const joined = instance.render(container);
		const otherContext = instance
			.render(container, "popup")
			.catch((error: unknown) => error);
		const otherContainer = instance
			.render(document.createElement("div"))
			.catch((error: unknown) => error);
		await startRecordingHost(container);
		await expect(rendering).resolves.toBeUndefined();
		await expect(joined).resolves.toBeUndefined();
		expect(await otherContext).toEqual(
			forgeFrameError("VALIDATION", "different container, context or window"),
		);
		expect(await otherContainer).toEqual(
			forgeFrameError("VALIDATION", "different container, context or window"),
		);
	});

	it("resolves render() when a rendered listener closes the instance", async () => {
		const { Component, container } = setup();
		const instance = Component({ amount: 1 });
		const closing: Promise<void>[] = [];
		instance.event.once("rendered", () => {
			closing.push(instance.close());
		});
		const rendering = instance.render(container);
		await startRecordingHost(container);
		await expect(rendering).resolves.toBeUndefined();
		await closing[0];
		const closed = await instance
			.updateProps({ amount: 2 })
			.catch((error: unknown) => error);
		expect(closed).toEqual(forgeFrameError("CLOSED"));
		// A close after a completed render names no render failure.
		expect((closed as Error).cause).toBeUndefined();
	});

	it("applies an update from a rendered listener after the updates queued during render", async () => {
		const { Component, container } = setup();
		const instance = Component({ amount: 1 });
		let fromRendered: Promise<void> | undefined;
		instance.event.once("rendered", () => {
			fromRendered = instance.updateProps({ amount: 3 });
		});
		const rendering = instance.render(container);
		const queued = instance.updateProps({ amount: 2 });
		const { host, notifications } = await startRecordingHost(container);
		await rendering;
		await queued;
		await fromRendered;
		expect(notifications).toEqual([1, 2, 3]);
		expect((await host.ready).amount).toBe(3);
	});

	it("runs held updates as unrendered updates after a retryable render failure", async () => {
		const { Component, container } = setup();
		const instance = Component({ amount: 1 });
		const earlier = instance.updateProps({ amount: 2 });
		const failed = instance.render("#missing-container");
		const held = instance.updateProps({ amount: 3 });
		let heldSettled = false;
		void held.then(() => {
			heldSettled = true;
		});
		await earlier;
		expect(heldSettled).toBe(false);
		await expect(failed).rejects.toThrow(
			forgeFrameError("VALIDATION", 'Container "#missing-container" not found'),
		);
		await held;

		const rendering = instance.render(container);
		const { host, notifications } = await startRecordingHost(container);
		await rendering;
		expect((await host.ready).amount).toBe(3);
		expect(notifications).toEqual([3]);
	});

	it("delivers held updates only after host.init() when the host defers INIT", async () => {
		const { Component, container } = setup();
		const instance = Component({ amount: 1 });
		const rendering = instance.render(container);
		const queued = instance.updateProps({ amount: 2 });
		let queuedSettled = false;
		void queued.then(() => {
			queuedSettled = true;
		});
		const { host, notifications } = await startRecordingHost(container, {
			autoInit: false,
		});
		expect((await host.ready).amount).toBe(1);
		await harness.flushMessages();
		expect(queuedSettled).toBe(false);
		expect(notifications).toEqual([1]);

		host.init();
		await rendering;
		await queued;
		expect(notifications).toEqual([1, 2]);
	});
});
