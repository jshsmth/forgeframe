/**
 * Integration tests for consumer lifecycle events across a real host.
 *
 * Covers event order, with the loading events, in iframes and popups, also when
 * a render fails or is cancelled; popup focus; the `exports` event across re-exports
 * and reconnection, declared props named like removed lifecycle callbacks,
 * and the `cspNonce` option staying on the consumer.
 */
import { describe, expect, it, vi } from "vitest";
import { PROTOCOL_VERSION, WINDOW_NAME_PREFIX } from "@/constants";
import { create, type EventType, prop } from "@/index";
import type { ComponentInstance } from "@/types";
import {
	createIframeIntegrationHarness,
	createPopupIntegrationHarness,
} from "./helpers";

const HOST_URL = "https://host.example.com/widget";

const RENDER_EVENTS = [
	"render",
	"prerender",
	"prerendered",
	"rendered",
	"error",
	"close",
	"closed",
] as const satisfies readonly EventType[];

/** Records the events of a render and its teardown, in order. */
function recordEvents(instance: Pick<ComponentInstance, "event">): string[] {
	const events: string[] = [];
	for (const name of RENDER_EVENTS)
		instance.event.on(name, () => {
			events.push(name);
		});
	return events;
}

function mount(): HTMLElement {
	const container = document.createElement("div");
	document.body.append(container);
	return container;
}

describe("Lifecycle events integration", () => {
	it("emits the loading events of an iframe around its loading content, before it asks for the page", async () => {
		const harness = createIframeIntegrationHarness();
		const container = mount();
		const instance = create({
			tag: "integration-iframe-loading-events",
			url: HOST_URL,
			prerenderTemplate: ({ doc }) => {
				const loading = doc.createElement("p");
				loading.id = "loading";
				return loading;
			},
		})();
		const events = recordEvents(instance);
		const look = () => ({
			loading: container.querySelector("#loading") !== null,
			iframe: container.querySelector("iframe") !== null,
			src: container.querySelector("iframe")?.getAttribute("src") ?? null,
		});
		const seen: Record<string, ReturnType<typeof look>> = {};
		for (const name of ["prerender", "prerendered"] as const)
			instance.event.on(name, () => {
				seen[name] = look();
			});

		const rendering = instance.render(container);
		await harness.bootstrapIframeHost(container);
		await rendering;
		await instance.close();

		expect(events).toEqual([
			"render",
			"prerender",
			"prerendered",
			"rendered",
			"close",
			"closed",
		]);
		expect(seen).toEqual({
			prerender: { loading: false, iframe: false, src: null },
			prerendered: { loading: true, iframe: true, src: null },
		});
	});

	it("emits the loading events of a popup around its loading content, before it goes to the page", async () => {
		const harness = createPopupIntegrationHarness();
		const instance = create({
			tag: "integration-popup-loading-events",
			url: HOST_URL,
			popupPrerenderTemplate: ({ doc }) => {
				const loading = doc.createElement("p");
				loading.id = "loading";
				return loading;
			},
		})();
		const events = recordEvents(instance);
		const look = () => ({
			opened: harness.getLastPopupOpen() !== null,
			loading: harness.hostWindow.document.querySelector("#loading") !== null,
			page: harness.getLastPopupNavigation(),
		});
		const seen: Record<string, ReturnType<typeof look>> = {};
		for (const name of ["prerender", "prerendered"] as const)
			instance.event.on(name, () => {
				seen[name] = look();
			});

		const rendering = instance.render(mount(), "popup");
		await harness.bootstrapPopupHost();
		await rendering;

		expect(events).toEqual(["render", "prerender", "prerendered", "rendered"]);
		expect(seen).toEqual({
			prerender: { opened: false, loading: false, page: null },
			prerendered: { opened: true, loading: true, page: null },
		});
	});

	it("emits both loading events when the templates show nothing", async () => {
		const harness = createIframeIntegrationHarness();
		const instance = create({
			tag: "integration-empty-loading-events",
			url: HOST_URL,
			prerenderTemplate: () => null,
			containerTemplate: () => null,
		})();
		const events = recordEvents(instance);

		await harness.renderHost(instance);

		expect(events).toEqual(["render", "prerender", "prerendered", "rendered"]);
	});

	it.each([
		["iframe", "prerender"],
		["iframe", "prerendered"],
		["popup", "prerender"],
		["popup", "prerendered"],
	] as const)(
		"stops the %s render that a %s listener closes, before it asks for the page",
		async (context, event) => {
			const iframe = context === "iframe";
			const popup = iframe ? null : createPopupIntegrationHarness();
			if (iframe) createIframeIntegrationHarness();
			const container = mount();
			const instance = create({
				tag: `integration-${context}-${event}-close`,
				url: HOST_URL,
			})();
			const events = recordEvents(instance);
			const closePopup = popup && vi.spyOn(popup.hostWindow, "close");
			let src: string | null | undefined;
			instance.event.on(event, () => {
				void instance.close();
			});
			instance.event.on("closed", () => {
				src = popup?.getLastPopupNavigation() ?? null;
			});

			await expect(instance.render(container, context)).rejects.toEqual(
				expect.objectContaining({ code: "CANCELLED" }),
			);
			await instance.close();

			expect(events).toEqual([
				"render",
				"prerender",
				...(event === "prerendered" ? ["prerendered"] : []),
				"close",
				"closed",
			]);
			expect(src).toBeNull();
			expect(container.childElementCount).toBe(0);
			if (closePopup)
				expect(closePopup).toHaveBeenCalledTimes(
					event === "prerendered" ? 1 : 0,
				);
		},
	);

	it("emits prerender without prerendered for a blocked popup, and both on the next render", async () => {
		const harness = createPopupIntegrationHarness();
		const container = mount();
		const instance = create({
			tag: "integration-blocked-popup-events",
			url: HOST_URL,
		})();
		const events = recordEvents(instance);

		harness.blockNextPopup();
		await expect(instance.render(container, "popup")).rejects.toEqual(
			expect.objectContaining({ code: "POPUP_BLOCKED" }),
		);
		expect(events.splice(0)).toEqual(["render", "prerender"]);

		const rendering = instance.render(container, "popup");
		await harness.bootstrapPopupHost();
		await rendering;
		expect(events).toEqual(["render", "prerender", "prerendered", "rendered"]);
	});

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
		const events = recordEvents(instance);

		await expect(instance.render(container)).rejects.toBe(failure);

		expect(events).toEqual(["render", "prerender", "closed"]);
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
