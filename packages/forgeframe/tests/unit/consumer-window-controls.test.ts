/**
 * Window controls of `@/core/consumer`: focusing, resizing and closing the
 * iframe or popup, and the controls that loading templates receive.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { CONTEXT, EVENT } from "@/constants";
import { ConsumerComponent } from "@/core/consumer";
import * as iframeRender from "@/render/iframe";
import * as popupRender from "@/render/popup";
import type {
	ComponentBaseOptions,
	ComponentUrlOptions,
} from "@/types/runtime";
import { HOST_ORIGIN } from "../consumer-bridge";
import { createFrameWindow } from "../frame-window";

const createdConsumers: Array<ConsumerComponent<Record<string, unknown>>> = [];

type Consumer = ConsumerComponent<Record<string, unknown>>;

/**
 * Private consumer members these tests drive directly. Each one is read from
 * the class, so a renamed or retyped internal fails to compile here.
 */
type ConsumerInternals = {
	transport: Consumer["transport"];
	renderer: Consumer["renderer"];
	resizeForHost: Consumer["resizeForHost"];
	prerender: Consumer["prerender"];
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
			tag: "consumer-window-controls",
			url: "https://host.example.com/widget",
			...options,
		},
		props,
	);
	createdConsumers.push(consumer);
	return consumer;
}

afterEach(async () => {
	for (const consumer of createdConsumers.splice(0)) {
		await consumer.close();
	}
	document.body.innerHTML = "";
});

describe("Consumer window controls", () => {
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

	it("neither focuses nor resizes a popup that has just closed", async () => {
		const consumer = createConsumer();
		const internal = getInternals(consumer);
		const popup = createFrameWindow({ closed: true });
		const focusPopup = vi.spyOn(popup, "focus");
		const resizeTo = vi.spyOn(popup, "resizeTo");
		const heard = vi.fn();
		consumer.event.on(EVENT.FOCUS, heard);
		consumer.event.on(EVENT.RESIZE, heard);

		internal.renderer.context = CONTEXT.POPUP;
		internal.transport.attachHostWindow(popup, HOST_ORIGIN);
		await consumer.focus();
		await consumer.resize({ width: 480, height: 300 });

		expect(focusPopup).not.toHaveBeenCalled();
		expect(resizeTo).not.toHaveBeenCalled();
		expect(heard).not.toHaveBeenCalled();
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
