/**
 * Integration tests for consumer teardown across a real host.
 *
 * Covers the consumer's `message` listeners, the popup close watcher, and
 * host requests that arrive after `close()`.
 */
import { describe, expect, it, vi } from "vitest";
import { MESSAGE_NAME } from "@/constants";
import { create } from "@/index";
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
});
