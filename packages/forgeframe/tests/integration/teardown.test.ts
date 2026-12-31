/**
 * Integration tests for consumer teardown across a real host.
 *
 * Covers the consumer's `message` listeners, the popup close watcher, and
 * host requests that arrive after `close()`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MESSAGE_NAME } from "@/constants";
import { create, initHost } from "@/index";
import * as iframeElement from "@/render/iframe";
import * as popupWindow from "@/render/popup";
import {
	createIframeIntegrationHarness,
	createPopupIntegrationHarness,
	dispatchForgeFrameRequest,
} from "./helpers";

const HOST_URL = "https://host.example.com/widget";

describe("Consumer teardown", () => {
	it("removes every message listener it added and the iframe on close()", async () => {
		const harness = createIframeIntegrationHarness();
		const added = vi.spyOn(harness.consumerWindow, "addEventListener");
		const removed = vi.spyOn(harness.consumerWindow, "removeEventListener");
		const Component = create({ tag: "teardown-listeners", url: HOST_URL });
		const instance = Component();

		const { container } = await harness.renderHost(instance);
		await instance.close();

		const messageListeners = (spy: typeof added) =>
			spy.mock.calls
				.filter(([type]) => type === "message")
				.map(([, listener]) => listener);
		const addedListeners = messageListeners(added);
		expect(addedListeners).not.toHaveLength(0);
		expect(messageListeners(removed)).toHaveLength(addedListeners.length);
		expect(messageListeners(removed)).toEqual(
			expect.arrayContaining(addedListeners),
		);
		expect(container.querySelector("iframe")).toBeNull();
		expect(Component.instances).toHaveLength(0);
	});

	it("answers host requests until close() and ignores them afterwards", async () => {
		const harness = createIframeIntegrationHarness();
		const instance = create({ tag: "teardown-requests", url: HOST_URL })();
		const resized = vi.fn();
		instance.event.on("resize", resized);
		await harness.renderHost(instance);
		const replies = vi.spyOn(harness.hostWindow, "postMessage");
		const requestResize = () =>
			dispatchForgeFrameRequest({
				targetWindow: harness.consumerWindow,
				sourceWindow: harness.hostWindow,
				origin: harness.hostOrigin,
				name: MESSAGE_NAME.RESIZE,
				data: { width: 200, height: 100 },
				claimedUid: instance.uid,
			});

		requestResize();
		await vi.waitFor(() => expect(replies).toHaveBeenCalledOnce());
		expect(resized).toHaveBeenCalledOnce();

		await instance.close();
		replies.mockClear();
		requestResize();
		await harness.flushMessages();

		expect(replies).not.toHaveBeenCalled();
		expect(resized).toHaveBeenCalledOnce();
	});

	it("stops watching a popup for closure on close()", async () => {
		const harness = createPopupIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const watchPopupClose = popupWindow.watchPopupClose;
		const stops: Array<ReturnType<typeof vi.fn>> = [];
		vi.spyOn(popupWindow, "watchPopupClose").mockImplementation(
			(popup, onClose) => {
				const stop = vi.fn(watchPopupClose(popup, onClose));
				stops.push(stop);
				return stop;
			},
		);
		const instance = create({ tag: "teardown-popup", url: HOST_URL })();

		const rendering = instance.render(container, "popup");
		await harness.bootstrapPopupHost();
		await rendering;
		expect(stops).toHaveLength(1);
		expect(stops[0]).not.toHaveBeenCalled();

		await instance.close();

		expect(stops[0]).toHaveBeenCalledOnce();
	});

	it("stops watching a rendered iframe for removal on close()", async () => {
		const harness = createIframeIntegrationHarness();
		const watchIframeRemoval = iframeElement.watchIframeRemoval;
		const stops: Array<ReturnType<typeof vi.fn>> = [];
		vi.spyOn(iframeElement, "watchIframeRemoval").mockImplementation(
			(iframe, onRemoved) => {
				const stop = vi.fn(watchIframeRemoval(iframe, onRemoved));
				stops.push(stop);
				return stop;
			},
		);
		const instance = create({ tag: "teardown-iframe-watch", url: HOST_URL })();
		await harness.renderHost(instance);
		expect(stops).toHaveLength(1);
		expect(stops[0]).not.toHaveBeenCalled();

		await instance.close();

		expect(stops[0]).toHaveBeenCalledOnce();
	});

	it("closes a popup, and reports it, before pagehide returns", async () => {
		const harness = createPopupIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const closePopup = vi.spyOn(harness.hostWindow, "close");
		const instance = create({ tag: "teardown-pagehide", url: HOST_URL })();
		const closing = vi.fn();
		instance.event.on("close", closing);
		const rendering = instance.render(container, "popup");
		await harness.bootstrapPopupHost();
		await rendering;

		// The browser may freeze or discard the page as soon as this returns.
		harness.consumerWindow.dispatchEvent(new Event("pagehide"));

		expect(closing).toHaveBeenCalledOnce();
		expect(closePopup).toHaveBeenCalledOnce();
	});

	it("keeps a rendered iframe through pagehide, as the browser restores both", async () => {
		const harness = createIframeIntegrationHarness();
		const Component = create({
			tag: "teardown-iframe-pagehide",
			url: HOST_URL,
		});
		await harness.renderHost(Component());

		harness.consumerWindow.dispatchEvent(new Event("pagehide"));
		await harness.flushMessages();

		expect(Component.instances).toHaveLength(1);
	});

	describe("autoResize", () => {
		const observer = { observe: vi.fn(), disconnect: vi.fn() };

		beforeEach(() => {
			observer.observe.mockClear();
			observer.disconnect.mockClear();
			vi.stubGlobal(
				"ResizeObserver",
				class {
					observe = observer.observe;
					disconnect = observer.disconnect;
				},
			);
		});

		afterEach(() => {
			vi.unstubAllGlobals();
		});

		it("stops measuring when the host is destroyed", async () => {
			const harness = createIframeIntegrationHarness();
			const container = document.createElement("div");
			document.body.append(container);
			const rendering = create({
				tag: "teardown-resize",
				url: HOST_URL,
			})().render(container);
			harness.attachHostToIframe(await harness.waitForIframe(container));
			const host = harness.withHostGlobals(() =>
				initHost({
					props: "unchecked",
					consumerOrigins: "*",
					autoResize: true,
				}),
			);
			await rendering;
			expect(observer.observe).toHaveBeenCalledOnce();
			expect(observer.disconnect).not.toHaveBeenCalled();

			harness.withHostGlobals(() => host?.destroy());

			expect(observer.disconnect).toHaveBeenCalledOnce();
		});

		it("never measures in a popup, which keeps the size it opened with", async () => {
			const harness = createPopupIntegrationHarness();
			const container = document.createElement("div");
			document.body.append(container);
			const rendering = create({
				tag: "teardown-resize-popup",
				url: HOST_URL,
			})().render(container, "popup");
			await harness.waitForPopupOpen();
			harness.withHostGlobals(() =>
				initHost({
					props: "unchecked",
					consumerOrigins: "*",
					autoResize: true,
				}),
			);
			await rendering;
			expect(observer.observe).not.toHaveBeenCalled();
		});
	});
});
