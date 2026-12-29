/**
 * Integration tests for consumer lifecycle events across a real host.
 *
 * Covers popup event order and focus, the `exports` event across re-exports
 * and reconnection, declared props named like removed lifecycle callbacks,
 * and the `cspNonce` option staying on the consumer.
 */
import { describe, expect, it, vi } from "vitest";
import { PROTOCOL_VERSION, WINDOW_NAME_PREFIX } from "@/constants";
import { create, prop } from "@/index";
import {
	createIframeIntegrationHarness,
	createPopupIntegrationHarness,
} from "./helpers";

const HOST_URL = "https://host.example.com/widget";

describe("Lifecycle events integration", () => {
	it("emits render, rendered, focus, close and closed once each for a popup", async () => {
		const harness = createPopupIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const instance = create({
			tag: "integration-popup-events",
			url: HOST_URL,
		})();
		const events: string[] = [];
		for (const name of [
			"render",
			"rendered",
			"focus",
			"close",
			"closed",
		] as const) {
			instance.event.on(name, () => {
				events.push(name);
			});
		}

		const rendering = instance.render(container, "popup");
		const { host } = await harness.bootstrapPopupHost();
		await rendering;
		await harness.withHostGlobalsAsync(() => host.focus());
		await instance.close();

		expect(events).toEqual(["render", "rendered", "focus", "close", "closed"]);
	});

	it("emits closed without close when a failed render tears the instance down", async () => {
		createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const failure = new Error("Expected template failure");
		const instance = create({
			tag: "integration-failed-render-events",
			url: HOST_URL,
			prerenderTemplate: () => {
				throw failure;
			},
		})();
		const events: string[] = [];
		for (const name of ["render", "close", "closed"] as const) {
			instance.event.on(name, () => {
				events.push(name);
			});
		}

		await expect(instance.render(container)).rejects.toBe(failure);

		expect(events).toEqual(["render", "closed"]);
		expect(container.querySelector("iframe")).toBeNull();
	});

	it("emits exports after instance.exports is set, again on re-export, and not on reconnect", async () => {
		const harness = createIframeIntegrationHarness();
		const instance = create({
			tag: "integration-exports-event",
			url: HOST_URL,
		})();
		const received: Array<{ payload: unknown; current: unknown }> = [];
		instance.event.on("exports", (payload) => {
			received.push({ payload, current: instance.exports });
		});
		const { host } = await harness.renderHost(instance);

		await harness.withHostGlobalsAsync(() => host.export({ version: 1 }));
		await harness.withHostGlobalsAsync(() => host.export({ version: 2 }));
		expect(received).toEqual([
			{ payload: { version: 1 }, current: { version: 1 } },
			{ payload: { version: 2 }, current: { version: 2 } },
		]);

		// A replaced document reconnects without running host teardown.
		const silenced = vi
			.spyOn(harness.consumerWindow, "postMessage")
			.mockImplementation(() => {});
		harness.withHostGlobals(() => host.destroy());
		silenced.mockRestore();
		const nextHost = harness.bootstrapHost();
		if (!nextHost) throw new Error("Expected host reinitialization");
		await nextHost.ready;
		await harness.flushMessages();
		expect(instance.exports).toBeUndefined();
		expect(received).toHaveLength(2);

		await harness.withHostGlobalsAsync(() => nextHost.export({ version: 3 }));
		expect(received.at(-1)).toEqual({
			payload: { version: 3 },
			current: { version: 3 },
		});
	});

	it("sends declared props named like removed callbacks and never calls them itself", async () => {
		const harness = createIframeIntegrationHarness();
		const definitions = {
			onClose: prop.function({ args: [] }),
			onError: prop.function({ args: [prop.string()] }),
			onRendered: prop.function({ args: [] }),
		};
		const callbacks = {
			onClose: vi.fn(),
			onError: vi.fn(),
			onRendered: vi.fn(),
		};
		const instance = create({
			tag: "integration-declared-lifecycle-names",
			url: HOST_URL,
			props: definitions,
		})(callbacks);
		const { hostProps } = await harness.renderHost(instance, definitions);

		await harness.withHostGlobalsAsync(() => hostProps.onError("bad"));
		expect(callbacks.onError).toHaveBeenCalledExactlyOnceWith("bad");
		await instance.close();

		expect(callbacks.onClose).not.toHaveBeenCalled();
		expect(callbacks.onRendered).not.toHaveBeenCalled();
	});

	it("applies cspNonce to the spinner style and never sends it to the host", async () => {
		const harness = createIframeIntegrationHarness();
		const definitions = {
			label: prop.string(),
			// A prop that happens to share the option's name.
			cspNonce: { schema: prop.string(), sendToHost: false as const },
		};
		const instance = create({
			tag: "integration-csp-nonce",
			url: HOST_URL,
			props: definitions,
			cspNonce: "consumer-nonce",
		})({ label: "pay", cspNonce: "prop-nonce" });
		const { hostProps, iframe } = await harness.renderHost(
			instance,
			definitions,
		);

		const nonces = [...document.querySelectorAll("style")].map(
			(style) => style.nonce,
		);
		expect(nonces).toContain("consumer-nonce");
		expect(nonces).not.toContain("prop-nonce");
		// Decoded, because the encoded name hides any text it carries.
		const channel: unknown = JSON.parse(
			decodeURIComponent(atob(iframe.name.slice(WINDOW_NAME_PREFIX.length))),
		);
		expect(channel).toEqual({
			uid: instance.uid,
			tag: "integration-csp-nonce",
			protocolVersion: PROTOCOL_VERSION,
			context: "iframe",
			consumerDomain: window.location.origin,
		});
		expect(hostProps).toEqual({ label: "pay" });
	});
});
