/**
 * Branch coverage tests for `@/core/consumer` internals.
 *
 * Covers domain trust variants, render helper delegation, prop update edge paths, and guarded branches around URL/origin handling.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { CONTEXT, EVENT } from "@/constants";
import { ConsumerComponent } from "@/core/consumer";
import { prop } from "@/props/prop";
import * as iframeRender from "@/render/iframe";
import * as popupRender from "@/render/popup";
import type {
	ComponentBaseOptions,
	ComponentUrlOptions,
} from "@/types/runtime";
import { createDeferred } from "@/utils/promise";
import {
	callConsumerCallback,
	HOST_ORIGIN,
	hostSource,
	sentCallbackId,
} from "../consumer-bridge";
import { forgeFrameError } from "../forgeframe-error";
import { createFrameWindow } from "../frame-window";

const createdConsumers: Array<ConsumerComponent<Record<string, unknown>>> = [];

type Consumer = ConsumerComponent<Record<string, unknown>>;
type Transport = Consumer["transport"];

/**
 * Private consumer members these branch tests drive directly. Each one is read
 * from the class, so a renamed or retyped internal fails to compile here. The
 * messenger's trusted-origin sets are private and have no public reader.
 */
type ConsumerInternals = {
	transport: Omit<Transport, "messenger"> & {
		messenger: Pick<Transport["messenger"], "send"> & {
			allowedOrigins: Set<string>;
			allowedOriginPatterns: RegExp[];
		};
	};
	renderer: Consumer["renderer"];
	resolveContainer: Consumer["resolveContainer"];
	resizeForHost: Consumer["resizeForHost"];
	prerender: Consumer["prerender"];
	open: Consumer["open"];
	submitBodyForm: Consumer["submitBodyForm"];
	destroy: Consumer["destroy"];
};

/**
 * Reads private consumer members, which TypeScript only exposes through an
 * assertion; widening to `object` first lets one assertion do it.
 */
function getInternals(component: Consumer): ConsumerInternals {
	const members: object = component;
	return members as ConsumerInternals;
}

/**
 * Creates a consumer instance and tracks it for teardown at the end of each test.
 */
function createConsumer(
	options: Partial<
		ComponentBaseOptions & Extract<ComponentUrlOptions, { url: string }>
	> = {},
	props: Record<string, unknown> = {},
): ConsumerComponent<Record<string, unknown>> {
	const consumer = new ConsumerComponent<Record<string, unknown>>(
		{
			tag: "consumer-internal-branches-component",
			url: "https://host.example.com/widget",
			...options,
		},
		props,
	);
	createdConsumers.push(consumer);
	return consumer;
}

/** Calls a callback the consumer sent to the host, as the opened host window. */
function callHostCallback(
	consumer: ConsumerComponent<Record<string, unknown>>,
	id: string,
): unknown {
	return callConsumerCallback(
		getInternals(consumer).transport,
		id,
		hostSource(window),
	);
}

afterEach(async () => {
	for (const consumer of createdConsumers.splice(0)) {
		await consumer.close();
	}
	document.body.innerHTML = "";
});

describe("Consumer branch coverage and edge paths", () => {
	it("should trust mixed array domain option entries including RegExp", () => {
		const consumer = createConsumer({
			url: "https://api.trusted.example.com/widget",
			hostOrigins: [
				"https://trusted-a.example.com",
				/^https:\/\/.*\.trusted\.example\.com$/,
			],
		});
		const internalMessenger = getInternals(consumer).transport.messenger;

		expect(Array.from(internalMessenger.allowedOrigins)).toContain(
			"https://trusted-a.example.com",
		);
		expect(internalMessenger.allowedOriginPatterns).toHaveLength(1);
		expect(
			internalMessenger.allowedOriginPatterns[0]?.test(
				"https://api.trusted.example.com",
			),
		).toBe(true);
	});

	it("should trust domain option when configured as RegExp", () => {
		const consumer = createConsumer({
			url: "https://api.trusted.example.com/widget",
			hostOrigins: /^https:\/\/.*\.trusted\.example\.com$/,
		});
		const patterns =
			getInternals(consumer).transport.messenger.allowedOriginPatterns;

		expect(patterns).toHaveLength(1);
		expect(patterns[0]?.test("https://api.trusted.example.com")).toBe(true);
	});

	it("should focus iframe and popup contexts through dedicated render helpers", async () => {
		const consumer = createConsumer();
		const internal = getInternals(consumer);
		const iframe = document.createElement("iframe");
		const popup = createFrameWindow();
		const focusIframeSpy = vi
			.spyOn(iframeRender, "focusIframe")
			.mockImplementation(() => {});
		const focusPopupSpy = vi
			.spyOn(popupRender, "focusPopup")
			.mockImplementation(() => {});

		internal.renderer.context = CONTEXT.IFRAME;
		internal.renderer.iframe = iframe;

		await consumer.focus();
		expect(focusIframeSpy).toHaveBeenCalledWith(iframe);

		internal.renderer.context = CONTEXT.POPUP;
		internal.transport.attachHostWindow(popup, HOST_ORIGIN);

		await consumer.focus();
		expect(focusPopupSpy).toHaveBeenCalledWith(popup);
	});

	it("resizes an open popup and reports no resize when none is open", async () => {
		const consumer = createConsumer();
		const internal = getInternals(consumer);
		const popup = createFrameWindow();

		const resizePopupSpy = vi
			.spyOn(popupRender, "resizePopup")
			.mockImplementation(() => true);

		internal.renderer.context = CONTEXT.POPUP;
		internal.transport.attachHostWindow(popup, HOST_ORIGIN);

		await consumer.resize({ width: 480, height: 300 });
		expect(resizePopupSpy).toHaveBeenCalledWith(popup, {
			width: 480,
			height: 300,
		});

		// A popup that is not open has nothing to resize and reports no resize.
		internal.transport.attachHostWindow(null, HOST_ORIGIN);
		resizePopupSpy.mockClear();
		const resized = vi.fn();
		consumer.event.on(EVENT.RESIZE, resized);
		await consumer.resize({ width: 500, height: 320 });
		expect(resizePopupSpy).not.toHaveBeenCalled();
		expect(resized).not.toHaveBeenCalled();
	});

	it("emits resize for a host request only when something was resized", () => {
		const consumer = createConsumer();
		const internal = getInternals(consumer);
		const resized = vi.fn();
		consumer.event.on(EVENT.RESIZE, resized);

		// An iframe context with nothing mounted applies nothing.
		internal.resizeForHost({ width: 300, height: 200 });
		expect(resized).not.toHaveBeenCalled();

		// A popup that is not open did not resize itself.
		internal.renderer.context = CONTEXT.POPUP;
		internal.resizeForHost({ width: 310, height: 220 });
		expect(resized).not.toHaveBeenCalled();

		// An open popup host has already resized its own window.
		internal.transport.attachHostWindow(createFrameWindow(), HOST_ORIGIN);
		internal.resizeForHost({ width: 320, height: 240 });
		expect(resized).toHaveBeenCalledExactlyOnceWith({
			width: 320,
			height: 240,
		});
	});

	it("should keep previous function refs until host props update is sent", async () => {
		const consumer = createConsumer(
			{
				props: {
					onSubmit: prop.function().optional(),
				},
			},
			{
				onSubmit: vi.fn(),
			},
		);

		getInternals(consumer).transport.attachHostWindow(window, HOST_ORIGIN);

		const sendSpy = vi
			.spyOn(getInternals(consumer).transport.messenger, "send")
			.mockResolvedValue(undefined);

		await consumer.updateProps({ onSubmit: () => "previous" });
		const previousRefId = sentCallbackId(sendSpy, 0, "onSubmit");

		sendSpy.mockImplementationOnce(async () => {
			// The host may still call the previous callback until it acknowledges.
			await expect(callHostCallback(consumer, previousRefId)).resolves.toBe(
				"previous",
			);
			return undefined;
		});

		await expect(
			consumer.updateProps({ onSubmit: () => "next" }),
		).resolves.toBeUndefined();
		await expect(callHostCallback(consumer, previousRefId)).rejects.toThrow(
			forgeFrameError("CLOSED", "not found"),
		);
		await expect(
			callHostCallback(consumer, sentCallbackId(sendSpy, 1, "onSubmit")),
		).resolves.toBe("next");
	});

	it("should serialize concurrent prop updates to avoid batch ref races", async () => {
		const consumer = createConsumer(
			{
				props: {
					onSubmit: prop.function().optional(),
				},
			},
			{
				onSubmit: vi.fn(),
			},
		);

		getInternals(consumer).transport.attachHostWindow(window, HOST_ORIGIN);

		const firstSend = createDeferred<void>();
		const secondSend = createDeferred<void>();

		const sendSpy = vi
			.spyOn(getInternals(consumer).transport.messenger, "send")
			.mockImplementation(async () => {
				return sendSpy.mock.calls.length === 1
					? firstSend.promise
					: secondSend.promise;
			});

		const firstUpdate = consumer.updateProps({ onSubmit: () => "first" });
		const secondUpdate = consumer.updateProps({ onSubmit: () => "second" });

		await Promise.resolve();
		expect(sendSpy).toHaveBeenCalledTimes(1);

		firstSend.resolve();
		await firstUpdate;

		await Promise.resolve();
		expect(sendSpy).toHaveBeenCalledTimes(2);

		secondSend.resolve();

		await expect(secondUpdate).resolves.toBeUndefined();
		await expect(
			callHostCallback(consumer, sentCallbackId(sendSpy, 0, "onSubmit")),
		).rejects.toThrow(forgeFrameError("CLOSED", "not found"));
		await expect(
			callHostCallback(consumer, sentCallbackId(sendSpy, 1, "onSubmit")),
		).resolves.toBe("second");
	});

	it("should resolve existing selector containers to HTMLElement", () => {
		const consumer = createConsumer();
		const container = document.createElement("div");
		container.id = "resolve-container-target";
		document.body.appendChild(container);

		const resolved = getInternals(consumer).resolveContainer(
			"#resolve-container-target",
		);

		expect(resolved).toBe(container);
	});

	it("should invoke close/focus callbacks exposed to prerender and container templates", async () => {
		const closeSpy = vi.fn().mockResolvedValue(undefined);
		const focusSpy = vi.fn();
		const consumer = createConsumer({
			prerenderTemplate: (ctx) => {
				void ctx.close();
				ctx.focus();
				return document.createElement("div");
			},
			containerTemplate: (ctx) => {
				void ctx.close();
				ctx.focus();
				return document.createElement("div");
			},
		});

		vi.spyOn(consumer, "close").mockImplementation(closeSpy);
		vi.spyOn(consumer, "focus").mockImplementation(focusSpy);

		getInternals(consumer).renderer.container = document.createElement("div");

		await getInternals(consumer).prerender();

		expect(closeSpy).toHaveBeenCalled();
		expect(focusSpy).toHaveBeenCalled();
	});

	it("should close popup windows and remove prerender elements during destroy", async () => {
		const consumer = createConsumer();
		const internal = getInternals(consumer);
		const popupWindow = createFrameWindow();
		const prerenderElement = document.createElement("div");
		const removeSpy = vi.spyOn(prerenderElement, "remove");
		const closePopupSpy = vi
			.spyOn(popupRender, "closePopup")
			.mockImplementation(() => {});

		internal.renderer.context = CONTEXT.POPUP;
		internal.transport.attachHostWindow(popupWindow, HOST_ORIGIN);
		internal.renderer.prerenderElement = prerenderElement;

		await getInternals(consumer).destroy();

		expect(closePopupSpy).toHaveBeenCalledWith(popupWindow);
		expect(removeSpy).toHaveBeenCalledTimes(1);
	});
});
