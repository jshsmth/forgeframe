/**
 * Integration tests covering popup bootstrap behavior.
 *
 * Exercises popup rendering, `window.open()` bootstrap, and host initialization
 * through the real popup messaging pipeline.
 */
import { describe, expect, it, vi } from "vitest";
import { create, prop } from "@/index";
import type { PrerenderTemplate, PropsDefinition } from "@/types";
import { forgeFrameError } from "../forgeframe-error";
import { createPopupIntegrationHarness } from "./helpers";

type PopupProps = {
	amount: number;
	message: string;
};

const POPUP_PROP_DEFINITIONS: PropsDefinition<PopupProps> = {
	amount: { schema: prop.number() },
	message: { schema: prop.string() },
};

describe("Popup host handshake integration", () => {
	it("should resolve render() after initHost() completes the popup handshake", async () => {
		const harness = createPopupIntegrationHarness();

		const container = document.createElement("div");
		document.body.appendChild(container);

		const PopupComponent = create({
			tag: "integration-popup-handshake-component",
			url: "https://host.example.com/widget",
			props: POPUP_PROP_DEFINITIONS,
		});

		const instance = PopupComponent({
			amount: 9,
			message: "Popup ready",
		});

		const renderPromise = instance.render(container, "popup");
		const popupOpen = await harness.waitForPopupOpen();
		const { host, hostProps } = await harness.bootstrapPopupHost(
			POPUP_PROP_DEFINITIONS,
		);

		await expect(renderPromise).resolves.toBeUndefined();

		expect(popupOpen.url).toBe("about:blank");
		expect(harness.getLastPopupNavigation()).toBe(
			"https://host.example.com/widget",
		);
		expect(hostProps).toEqual({
			amount: 9,
			message: "Popup ready",
		});
		expect(host.consumerOrigin).toBe(harness.consumerOrigin);
		expect(container.childElementCount).toBe(0);
		expect(container.isConnected).toBe(true);

		await harness.withHostGlobalsAsync(() => host.export({ ready: true }));

		expect(instance.exports).toEqual({ ready: true });
	});

	it("delivers an update queued during a popup render after the bootstrap snapshot", async () => {
		const harness = createPopupIntegrationHarness();
		const container = document.createElement("div");
		document.body.appendChild(container);
		const PopupComponent = create({
			tag: "integration-popup-held-update",
			url: "https://host.example.com/widget",
			props: POPUP_PROP_DEFINITIONS,
			context: "popup",
		});
		const instance = PopupComponent({ amount: 1, message: "first" });
		const rendering = instance.render(container);
		const held = instance.updateProps({ amount: 2 });
		const { host, hostProps } = await harness.bootstrapPopupHost(
			POPUP_PROP_DEFINITIONS,
		);
		expect((await host.ready).amount).toBe(1);
		const notified = vi.fn();
		host.onProps(notified);
		await Promise.all([rendering, held]);
		expect(hostProps.amount).toBe(2);
		expect(notified).toHaveBeenLastCalledWith(
			expect.objectContaining({ amount: 2, message: "first" }),
		);
	});

	it("resizes a cross-origin popup from the host and throws for consumer-initiated resizing", async () => {
		const harness = createPopupIntegrationHarness();
		const container = document.createElement("div");
		document.body.appendChild(container);
		const PopupComponent = create({
			tag: "integration-popup-resize-component",
			url: "https://host.example.com/widget",
			props: POPUP_PROP_DEFINITIONS,
		});
		const instance = PopupComponent({ amount: 1, message: "resize" });
		const renderPromise = instance.render(container, "popup");
		const { host } = await harness.bootstrapPopupHost(POPUP_PROP_DEFINITIONS);
		await renderPromise;

		// Only the popup's own document may resize it; other origins get a SecurityError.
		const hostResizes: Array<[number, number]> = [];
		let deniedAccesses = 0;
		const fromHost = () => globalThis.window === harness.hostWindow;
		const denyOtherOrigins = <T>(read: () => T) => {
			if (!fromHost()) {
				deniedAccesses++;
				throw new DOMException("Blocked cross-origin access", "SecurityError");
			}
			return read();
		};
		Object.defineProperties(harness.hostWindow, {
			outerWidth: {
				configurable: true,
				get: () => denyOtherOrigins(() => 500),
			},
			outerHeight: {
				configurable: true,
				get: () => denyOtherOrigins(() => 500),
			},
			resizeTo: {
				configurable: true,
				value: (width: number, height: number) =>
					denyOtherOrigins(() => hostResizes.push([width, height])),
			},
		});
		const resized = vi.fn();
		instance.event.on("resize", resized);

		// The refusal is synchronous, at the line that asked for it.
		expect(() => instance.resize({ width: 600, height: 400 })).toThrow(
			expect.objectContaining({
				name: "ForgeFrameError",
				code: "VALIDATION",
				message: expect.stringContaining(
					'Cannot resize the popup for component "integration-popup-resize-component"',
				),
			}),
		);
		expect(resized).not.toHaveBeenCalled();

		// Start the host call with host globals only; the consumer then handles RESIZE.
		const deniedBeforeHostResize = deniedAccesses;
		await harness.withHostGlobals(() =>
			host.resize({ width: 640, height: 480 }),
		);
		expect(hostResizes).toEqual([[640, 480]]);
		// The consumer does not retry a resize the host already applied.
		expect(deniedAccesses).toBe(deniedBeforeHostResize);
		expect(resized).toHaveBeenCalledExactlyOnceWith({
			width: 640,
			height: 480,
		});
	});

	it("should remove popup loading artifacts and close the popup after initialization fails", async () => {
		const harness = createPopupIntegrationHarness();
		const container = document.createElement("div");
		document.body.appendChild(container);
		const PopupComponent = create({
			tag: "integration-popup-timeout",
			url: "https://host.example.com/widget",
			initTimeout: 10,
		});
		const instance = PopupComponent({});
		const closeSpy = vi.spyOn(harness.hostWindow, "close");
		const outcome = instance
			.render(container, "popup")
			.catch((error: unknown) => error);
		await harness.waitForPopupOpen();
		expect(await outcome).toEqual(
			forgeFrameError("INIT_TIMEOUT", "did not initialize within 10ms"),
		);
		expect(container.childElementCount).toBe(0);
		expect(closeSpy).toHaveBeenCalledOnce();
	});

	it("should reject render() with POPUP_BLOCKED when the browser blocks the popup", async () => {
		const harness = createPopupIntegrationHarness();
		harness.blockNextPopup();

		const container = document.createElement("div");
		document.body.appendChild(container);

		const PopupComponent = create({
			tag: "integration-popup-blocked-component",
			url: "https://host.example.com/widget",
		});

		const instance = PopupComponent({});

		const rejection = instance.render(container, "popup");
		await expect(rejection).rejects.toThrow(forgeFrameError("POPUP_BLOCKED"));
		expect(container.childElementCount).toBe(0);
		expect(harness.getLastPopupOpen()).toBeNull();
		// The instance stays open, so the caller can fall back to an iframe.
		expect(PopupComponent.instances).toContain(instance);
		const closed = vi.fn();
		instance.event.on("closed", closed);
		const fallback = instance.render(container, "iframe");
		expect(container.querySelector("iframe")).not.toBeNull();
		await instance.close();
		await expect(fallback).rejects.toThrow(forgeFrameError("CANCELLED"));
		expect(closed).toHaveBeenCalledOnce();
	});

	describe("loading content", () => {
		const renderWithTemplate = (
			tag: string,
			popupPrerenderTemplate?: PrerenderTemplate,
		) => {
			const harness = createPopupIntegrationHarness();
			const container = document.createElement("div");
			document.body.append(container);
			const instance = create({
				tag,
				url: "https://host.example.com/widget",
				context: "popup",
				...(popupPrerenderTemplate ? { popupPrerenderTemplate } : {}),
			})();
			return { harness, container, instance };
		};

		it("passes popupPrerenderTemplate the popup's own document and body", async () => {
			const template = vi.fn<PrerenderTemplate>(({ doc }) =>
				doc.createElement("p"),
			);
			const { harness, container, instance } = renderWithTemplate(
				"popup-loading-context",
				template,
			);
			const rendering = instance.render(container);
			await harness.waitForPopupOpen();
			const { document: popupDocument } = harness.hostWindow;

			expect(template).toHaveBeenCalledExactlyOnceWith(
				expect.objectContaining({
					uid: instance.uid,
					context: "popup",
					doc: popupDocument,
					container: popupDocument.body,
					frame: null,
					prerenderFrame: null,
				}),
			);
			expect(popupDocument.querySelector("p")).not.toBeNull();
			await harness.bootstrapPopupHost();
			await rendering;
		});

		it("leaves the popup blank when popupPrerenderTemplate returns null", async () => {
			const { harness, container, instance } = renderWithTemplate(
				"popup-loading-blank",
				() => null,
			);
			const rendering = instance.render(container);
			await harness.waitForPopupOpen();
			expect(harness.hostWindow.document.body.childElementCount).toBe(0);
			await harness.bootstrapPopupHost();
			await rendering;
		});

		it("closes the popup when popupPrerenderTemplate throws", async () => {
			const { harness, container, instance } = renderWithTemplate(
				"popup-loading-throws",
				() => {
					throw new Error("template failed");
				},
			);
			const closePopup = vi.spyOn(harness.hostWindow, "close");
			await expect(instance.render(container)).rejects.toThrow(
				"template failed",
			);
			expect(closePopup).toHaveBeenCalled();
		});
	});
});
