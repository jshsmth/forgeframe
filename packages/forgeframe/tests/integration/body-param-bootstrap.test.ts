/**
 * Integration tests covering initial bodyParam bootstrap flows.
 *
 * Verifies that iframe and popup hosts both use hidden-form POST bootstrap
 * while still completing host initialization through `window.name`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { create, prop } from "@/index";
import type { PropsDefinition } from "@/types";
import { forgeFrameError } from "../forgeframe-error";
import { createFrameWindow } from "../frame-window";
import {
	createIframeIntegrationHarness,
	createPopupIntegrationHarness,
} from "./helpers";

type BodyParamProps = {
	token: string;
	mode: string;
};

const BODY_PARAM_PROP_DEFINITIONS: PropsDefinition<BodyParamProps> = {
	token: { schema: prop.string(), bodyParam: true },
	mode: { schema: prop.string(), queryParam: true },
};

describe("Body param bootstrap integration", () => {
	afterEach(() => {
		// Restore spies before the harness cleans up, so its own restores are not overwritten.
		vi.restoreAllMocks();
	});

	it("should submit iframe body params through a hidden form and still initialize host props", async () => {
		const harness = createIframeIntegrationHarness();

		const BodyParamComponent = create({
			tag: "integration-iframe-body-param-component",
			url: "https://host.example.com/widget",
			props: BODY_PARAM_PROP_DEFINITIONS,
		});

		const instance = BodyParamComponent({
			token: "abc123",
			mode: "embedded",
		});

		const { hostProps, iframe } = await harness.renderHost(
			instance,
			BODY_PARAM_PROP_DEFINITIONS,
		);

		expect(harness.getLastFormSubmission()).toEqual({
			action: "https://host.example.com/widget?mode=embedded",
			target: iframe.name,
			method: "POST",
			fields: { token: "abc123" },
		});
		expect(document.querySelector("form")).toBeNull();
		expect(hostProps).toEqual({
			token: "abc123",
			mode: "embedded",
		});
	});

	it("should open a popup on about:blank, submit body params, and initialize host props", async () => {
		const harness = createPopupIntegrationHarness();

		const container = document.createElement("div");
		document.body.appendChild(container);

		const BodyParamComponent = create({
			tag: "integration-popup-body-param-component",
			url: "https://host.example.com/widget",
			props: BODY_PARAM_PROP_DEFINITIONS,
		});

		const instance = BodyParamComponent({
			token: "popup-token",
			mode: "popup",
		});

		const renderPromise = instance.render(container, "popup");
		const popupOpen = await harness.waitForPopupOpen();
		const { hostProps } = await harness.bootstrapPopupHost(
			BODY_PARAM_PROP_DEFINITIONS,
		);

		await expect(renderPromise).resolves.toBeUndefined();

		expect(popupOpen.url).toBe("about:blank");
		expect(harness.getLastFormSubmission()).toEqual({
			action: "https://host.example.com/widget?mode=popup",
			target: popupOpen.name,
			method: "POST",
			fields: { token: "popup-token" },
		});
		expect(document.querySelector("form")).toBeNull();
		expect(hostProps).toEqual({
			token: "popup-token",
			mode: "popup",
		});
	});

	it("rejects a detached iframe container before posting body params, and renders once attached", async () => {
		const harness = createIframeIntegrationHarness();
		const BodyParamComponent = create({
			tag: "integration-detached-body-param-component",
			url: "https://host.example.com/widget",
			props: BODY_PARAM_PROP_DEFINITIONS,
		});
		const instance = BodyParamComponent({ token: "secret", mode: "embedded" });
		const open = vi.spyOn(window, "open");
		const detached = document.createElement("div");

		await expect(instance.render(detached)).rejects.toThrow(
			forgeFrameError(
				"VALIDATION",
				"Iframe container must be attached to the document",
			),
		);
		expect(harness.getLastFormSubmission()).toBeNull();
		expect(open).not.toHaveBeenCalled();
		expect(detached.childElementCount).toBe(0);

		document.body.appendChild(detached);
		const renderPromise = instance.render(detached);
		const { hostProps } = await harness.bootstrapIframeHost(
			detached,
			BODY_PARAM_PROP_DEFINITIONS,
		);
		await expect(renderPromise).resolves.toBeUndefined();
		expect(harness.getLastFormSubmission()?.fields).toEqual({
			token: "secret",
		});
		expect(hostProps.token).toBe("secret");
	});

	it("includes updates admitted before render() in the initial request and bootstrap", async () => {
		const harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.appendChild(container);
		const Component = create({
			tag: "integration-body-param-admitted-updates",
			url: "https://host.example.com/widget",
			props: BODY_PARAM_PROP_DEFINITIONS,
		});
		// The render yields to admitted updates before creating its iframe, so
		// supply the host window at the frame boundary from the outset.
		vi.spyOn(
			HTMLIFrameElement.prototype,
			"contentWindow",
			"get",
		).mockReturnValue(harness.hostWindow);
		const instance = Component({ token: "t0", mode: "m0" });
		const first = instance.updateProps({ token: "t1", mode: "m1" });
		const second = instance.updateProps({ token: "t2", mode: "m2" });
		const rendering = instance.render(container);
		const { hostProps, host } = await harness.bootstrapIframeHost(
			container,
			BODY_PARAM_PROP_DEFINITIONS,
		);
		await Promise.all([first, second, rendering]);
		expect(harness.getLastFormSubmission()).toMatchObject({
			action: "https://host.example.com/widget?mode=m2",
			fields: { token: "t2" },
		});
		expect(await host.ready).toMatchObject({ token: "t2", mode: "m2" });
		expect(hostProps).toEqual({ token: "t2", mode: "m2" });
	});

	it("keeps an update requested during render out of the initial request and bootstrap", async () => {
		const harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.appendChild(container);
		const Component = create({
			tag: "integration-body-param-held-update",
			url: "https://host.example.com/widget",
			props: BODY_PARAM_PROP_DEFINITIONS,
		});
		const instance = Component({ token: "t0", mode: "m0" });
		const rendering = instance.render(container);
		const held = instance.updateProps({ token: "t1", mode: "m1" });
		const { hostProps, host } = await harness.bootstrapIframeHost(
			container,
			BODY_PARAM_PROP_DEFINITIONS,
		);
		const ready = await host.ready;
		expect({ token: ready.token, mode: ready.mode }).toEqual({
			token: "t0",
			mode: "m0",
		});
		expect(harness.getLastFormSubmission()).toMatchObject({
			action: "https://host.example.com/widget?mode=m0",
			fields: { token: "t0" },
		});
		await Promise.all([rendering, held]);
		expect(hostProps).toEqual({ token: "t1", mode: "m1" });
	});

	it("reports a moved iframe once, because its POST cannot be repeated, and rejects later updates", async () => {
		const harness = createIframeIntegrationHarness();
		const instance = create({
			tag: "integration-body-param-moved-frame",
			url: "https://host.example.com/widget",
			props: BODY_PARAM_PROP_DEFINITIONS,
		})({ token: "abc123", mode: "embedded" });
		const { iframe } = await harness.renderHost(
			instance,
			BODY_PARAM_PROP_DEFINITIONS,
		);
		const errors: Error[] = [];
		instance.event.on("error", (error) => {
			errors.push(error);
		});

		iframe.dispatchEvent(new Event("load"));
		expect(errors).toEqual([]);

		// jsdom does not reload a moved iframe, so give it the browser's new window.
		const movedWindow = createFrameWindow();
		Object.defineProperty(iframe, "contentWindow", { value: movedWindow });
		iframe.dispatchEvent(new Event("load"));
		iframe.dispatchEvent(new Event("load"));

		const moved = forgeFrameError("CLOSED", "POST cannot be repeated");
		expect(errors).toEqual([moved]);
		await expect(instance.updateProps({ mode: "next" })).rejects.toThrow(moved);
	});
});
