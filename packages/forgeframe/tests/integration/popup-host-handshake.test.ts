/**
 * Integration tests covering popup bootstrap behavior.
 *
 * Exercises popup rendering, `window.open()` bootstrap, and host initialization
 * through the real popup messaging pipeline.
 */
import { describe, expect, it, vi } from "vitest";
import { create, prop } from "@/index";
import type {
	ComponentOptions,
	PrerenderTemplate,
	PropsDefinition,
} from "@/types";
import { forgeFrameError } from "../forgeframe-error";
import { createFrameWindow } from "../frame-window";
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

	describe("popupFeatures", () => {
		const createPopup = (
			tag: string,
			popupFeatures: NonNullable<ComponentOptions<PopupProps>["popupFeatures"]>,
		) =>
			create({
				tag,
				url: "https://host.example.com/widget",
				props: POPUP_PROP_DEFINITIONS,
				context: "popup",
				dimensions: { width: 300, height: 200 },
				popupFeatures,
			});
		const mount = () => {
			const container = document.createElement("div");
			document.body.append(container);
			return container;
		};

		it("places the popup, and keeps its size from dimensions", async () => {
			const harness = createPopupIntegrationHarness();
			const instance = createPopup("integration-popup-position", {
				left: 12,
				top: 34,
			})({ amount: 1, message: "placed" });

			const rendering = instance.render(mount());
			await harness.bootstrapPopupHost(POPUP_PROP_DEFINITIONS);
			await rendering;

			expect(harness.getLastPopupOpen()?.features).toContain(
				"width=300,height=200,left=12,top=34,",
			);
		});

		it("calls a function with the props each time the popup opens", async () => {
			const harness = createPopupIntegrationHarness();
			const popupFeatures = vi.fn(({ amount }: PopupProps) => ({
				left: amount,
			}));
			const instance = createPopup(
				"integration-popup-position-function",
				popupFeatures,
			)({ amount: 77, message: "placed" });
			expect(popupFeatures).not.toHaveBeenCalled();

			const container = mount();
			harness.blockNextPopup();
			await expect(instance.render(container)).rejects.toThrow(
				forgeFrameError("POPUP_BLOCKED"),
			);
			await instance.updateProps({ amount: 78 });
			const rendering = instance.render(container);
			await harness.bootstrapPopupHost(POPUP_PROP_DEFINITIONS);
			await rendering;

			expect(popupFeatures).toHaveBeenCalledTimes(2);
			expect(harness.getLastPopupOpen()?.features).toContain(",left=78,");
		});

		it("opens nothing when the function returns a feature that is refused", async () => {
			const harness = createPopupIntegrationHarness();
			const instance = createPopup(
				"integration-popup-position-refused",
				// JavaScript callers can return any feature.
				() => ({ noopener: true }) as object,
			)({ amount: 1, message: "refused" });

			await expect(instance.render(mount())).rejects.toThrow(
				forgeFrameError("VALIDATION", 'popupFeatures cannot have "noopener"'),
			);
			expect(harness.getLastPopupOpen()).toBeNull();
		});

		it("does not open a popup that the function closed", async () => {
			const harness = createPopupIntegrationHarness();
			const instance = createPopup("integration-popup-position-close", () => {
				void instance.close();
				return {};
			})({ amount: 1, message: "closed" });

			await expect(instance.render(mount())).rejects.toThrow(
				forgeFrameError("CANCELLED"),
			);
			expect(harness.getLastPopupOpen()).toBeNull();
		});

		it("does not apply to an iframe or to a popup that the page opened", async () => {
			const harness = createPopupIntegrationHarness();
			const popupFeatures = vi.fn(() => ({ left: 1 }));
			const Popup = createPopup(
				"integration-popup-position-ignored",
				popupFeatures,
			);
			const popup = harness.openBlankPopup();
			const instance = Popup({ amount: 1, message: "supplied" });
			const rendering = instance.render(mount(), "popup", { window: popup });
			await harness.bootstrapSuppliedPopupHost(POPUP_PROP_DEFINITIONS);
			await rendering;

			const container = mount();
			const iframe = Popup({ amount: 1, message: "iframe" });
			const cancelled = iframe.render(container, "iframe").catch(() => {});
			await vi.waitFor(() =>
				expect(container.querySelector("iframe")).not.toBeNull(),
			);
			await iframe.close();
			await cancelled;

			expect(popupFeatures).not.toHaveBeenCalled();
		});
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

	describe("a popup the page opened itself", () => {
		const createPopupRender = (tag: string, props: { bad?: boolean } = {}) => {
			const harness = createPopupIntegrationHarness();
			const container = document.createElement("div");
			document.body.append(container);
			const Component = create({
				tag,
				url: "https://host.example.com/widget",
				context: "popup",
				props: POPUP_PROP_DEFINITIONS,
				validate: () => {
					if (props.bad) throw new Error("not yet");
				},
			});
			const instance = Component({ amount: 3, message: "supplied" });
			const popup = harness.openBlankPopup();
			const close = vi.spyOn(popup, "close").mockImplementation(() => {});
			return { harness, container, Component, instance, popup, close };
		};

		it("renders into it, replaces what the page drew, and closes it", async () => {
			const { harness, container, instance, popup, close } = createPopupRender(
				"supplied-popup-render",
			);
			popup.document.body.textContent = "Creating your order";
			const rendering = instance.render(container, "popup", { window: popup });
			const { hostProps } = await harness.bootstrapSuppliedPopupHost(
				POPUP_PROP_DEFINITIONS,
			);
			await rendering;
			expect(hostProps).toEqual({ amount: 3, message: "supplied" });
			expect(harness.getLastPopupOpen()).toBeNull();
			expect(harness.getLastPopupNavigation()).toBe(
				"https://host.example.com/widget",
			);
			expect(popup.document.body.textContent).not.toContain("Creating");
			expect(close).not.toHaveBeenCalled();
			await instance.close();
			expect(close).toHaveBeenCalledOnce();
		});

		it("rejects null with POPUP_BLOCKED and can still render an iframe", async () => {
			const { container, instance } = createPopupRender("supplied-blocked");
			await expect(
				instance.render(container, "popup", { window: null }),
			).rejects.toThrow(forgeFrameError("POPUP_BLOCKED"));
			const fallback = instance.render(container, "iframe");
			expect(container.querySelector("iframe")).not.toBeNull();
			await instance.close();
			await expect(fallback).rejects.toThrow(forgeFrameError("CANCELLED"));
		});

		it("opens its own popup when the window is undefined", async () => {
			const { harness, container, instance } =
				createPopupRender("supplied-undefined");
			const rendering = instance.render(container, "popup", {
				window: undefined,
			});
			expect((await harness.waitForPopupOpen()).url).toBe("about:blank");
			await instance.close();
			await expect(rendering).rejects.toThrow(forgeFrameError("CANCELLED"));
		});

		it.each<[string, (popup: Window) => void]>([
			[
				"shows a page",
				(popup) =>
					Object.defineProperty(popup, "location", {
						value: { href: "https://other.example.com/" },
					}),
			],
			[
				"denies access",
				(popup) =>
					Object.defineProperty(popup, "location", {
						get: () => {
							throw new DOMException("denied", "SecurityError");
						},
					}),
			],
			[
				"another page opened",
				(popup) => Object.defineProperty(popup, "opener", { value: null }),
			],
		])("rejects a window that %s and leaves it open", async (_label, spoil) => {
			const { container, Component } = createPopupRender("supplied-unusable");
			const frame = createFrameWindow();
			const close = vi.fn<Window["close"]>();
			const popup = {
				closed: false,
				name: "",
				opener: window,
				location: { href: "about:blank" },
				document: frame.document,
				close,
			} as unknown as Window;
			spoil(popup);
			const instance = Component({ amount: 1, message: "" });
			await expect(
				instance.render(container, "popup", { window: popup }),
			).rejects.toThrow(forgeFrameError("VALIDATION"));
			expect(close).not.toHaveBeenCalled();
			expect(Component.instances).toContain(instance);
		});

		it("rejects the window for an iframe render", async () => {
			const { container, instance, popup } = createPopupRender(
				"supplied-iframe-context",
			);
			await expect(
				instance.render(container, "iframe", { window: popup }),
			).rejects.toThrow(forgeFrameError("VALIDATION"));
		});

		it("rejects a window that another instance is loading in", async () => {
			const { container, Component, instance, popup, close } =
				createPopupRender("supplied-shared");
			const first = instance.render(container, "popup", { window: popup });
			await vi.waitFor(() => expect(popup.name).not.toBe(""));
			// Its navigation has started, but the window still reads as blank.
			vi.spyOn(popup.document, "URL", "get").mockReturnValue("about:blank");
			await expect(
				Component({ amount: 1, message: "" }).render(container, "popup", {
					window: popup,
				}),
			).rejects.toThrow(forgeFrameError("VALIDATION"));
			expect(close).not.toHaveBeenCalled();
			await instance.close();
			await expect(first).rejects.toThrow(forgeFrameError("CANCELLED"));
		});

		it("refuses a second render of the same window without closing the first's", async () => {
			const { harness, container, Component, instance, popup, close } =
				createPopupRender("supplied-same-tick");
			const second = Component({ amount: 1, message: "" });
			const secondRender = vi.fn();
			second.event.on("render", secondRender);
			const first = instance.render(container, "popup", { window: popup });
			const refused = second.render(container, "popup", { window: popup });
			await expect(refused).rejects.toThrow(forgeFrameError("VALIDATION"));
			await second.close();
			expect(secondRender).not.toHaveBeenCalled();
			await harness.bootstrapSuppliedPopupHost(POPUP_PROP_DEFINITIONS);
			await expect(first).resolves.toBeUndefined();
			expect(close).not.toHaveBeenCalled();
		});

		it("keeps its window while it waits for an earlier update", async () => {
			const { harness, container, Component, instance, popup, close } =
				createPopupRender("supplied-waiting");
			const update = instance.updateProps({ amount: 4 });
			const first = instance.render(container, "popup", { window: popup });
			await expect(
				Component({ amount: 1, message: "" }).render(container, "popup", {
					window: popup,
				}),
			).rejects.toThrow(forgeFrameError("VALIDATION"));
			await harness.bootstrapSuppliedPopupHost(POPUP_PROP_DEFINITIONS);
			await Promise.all([first, update]);
			expect(close).not.toHaveBeenCalled();
		});

		it("lets another instance use a window that a failed render gave back", async () => {
			const props = { bad: true };
			const { harness, container, Component, instance, popup } =
				createPopupRender("supplied-reuse", props);
			await expect(
				instance.render(container, "popup", { window: popup }),
			).rejects.toThrow(forgeFrameError("VALIDATION"));
			props.bad = false;
			const other = Component({ amount: 1, message: "" });
			const rendering = other.render(container, "popup", { window: popup });
			await harness.bootstrapSuppliedPopupHost(POPUP_PROP_DEFINITIONS);
			await expect(rendering).resolves.toBeUndefined();
		});

		it.each<[string, PrerenderTemplate, string]>([
			[
				"keeps what the page drew when the template returns null",
				() => null,
				"Creating",
			],
			[
				"replaces what the page drew when the template attaches its element",
				({ doc }) => {
					const element = doc.createElement("p");
					element.textContent = "Mine";
					doc.body.append(element);
					return element;
				},
				"Mine",
			],
			[
				"keeps page content that the template moved into its element",
				({ doc }) => {
					const element = doc.createElement("p");
					element.append(...doc.body.childNodes);
					return element;
				},
				"Creating",
			],
			[
				"shows the element of a cloned <template>",
				({ doc }) => {
					const template = doc.createElement("template");
					template.innerHTML = "<p>Cloned</p>";
					const fragment = doc.importNode(template.content, true);
					return fragment.firstElementChild as HTMLElement;
				},
				"Cloned",
			],
		])("%s", async (_label, popupPrerenderTemplate, text) => {
			const harness = createPopupIntegrationHarness();
			const container = document.createElement("div");
			document.body.append(container);
			const popup = harness.openBlankPopup();
			vi.spyOn(popup, "close").mockImplementation(() => {});
			popup.document.body.textContent = "Creating";
			const instance = create({
				tag: "supplied-loading",
				url: "https://host.example.com/widget",
				popupPrerenderTemplate,
			})();
			const rendering = instance.render(container, "popup", { window: popup });
			await vi.waitFor(() =>
				expect(harness.getLastPopupNavigation()).not.toBeNull(),
			);
			expect(popup.document.body.textContent).toBe(text);
			await instance.close();
			await expect(rendering).rejects.toThrow(forgeFrameError("CANCELLED"));
		});

		it("rejects with CLOSED when the user closed it first", async () => {
			const { container, Component, instance } =
				createPopupRender("supplied-closed");
			await expect(
				instance.render(container, "popup", {
					window: createFrameWindow({ closed: true }),
				}),
			).rejects.toThrow(forgeFrameError("CLOSED"));
			expect(Component.instances).toContain(instance);
		});

		it("rejects with CLOSED when the user closes it as rendering starts", async () => {
			const { harness, container, Component, instance, popup } =
				createPopupRender("supplied-closed-late");
			instance.event.on("render", () => {
				Object.defineProperty(popup, "closed", {
					configurable: true,
					value: true,
				});
			});
			await expect(
				instance.render(container, "popup", { window: popup }),
			).rejects.toThrow(forgeFrameError("CLOSED"));
			expect(harness.getLastPopupNavigation()).toBeNull();
			expect(Component.instances).not.toContain(instance);
		});

		it("closes it when the instance closes before the popup is used", async () => {
			const { harness, container, instance, popup, close } =
				createPopupRender("supplied-cancelled");
			instance.event.on("render", () => void instance.close());
			await expect(
				instance.render(container, "popup", { window: popup }),
			).rejects.toThrow(forgeFrameError("CANCELLED"));
			expect(close).toHaveBeenCalled();
			expect(harness.getLastPopupNavigation()).toBeNull();
		});

		it("leaves it open for a retry after a failure that keeps the instance", async () => {
			const props = { bad: true };
			const { harness, container, instance, popup, close } = createPopupRender(
				"supplied-retry",
				props,
			);
			await expect(
				instance.render(container, "popup", { window: popup }),
			).rejects.toThrow(forgeFrameError("VALIDATION"));
			expect(close).not.toHaveBeenCalled();
			props.bad = false;
			const retry = instance.render(container, "popup", { window: popup });
			await harness.bootstrapSuppliedPopupHost(POPUP_PROP_DEFINITIONS);
			await expect(retry).resolves.toBeUndefined();
		});

		it("no longer closes it once a failed render has given it back", async () => {
			const { container, instance, popup, close } = createPopupRender(
				"supplied-given-back",
				{ bad: true },
			);
			await expect(
				instance.render(container, "popup", { window: popup }),
			).rejects.toThrow(forgeFrameError("VALIDATION"));
			await instance.close();
			expect(close).not.toHaveBeenCalled();
		});

		it("joins a render in progress only for the same window", async () => {
			const { harness, container, instance, popup } =
				createPopupRender("supplied-join");
			const first = instance.render(container, "popup", { window: popup });
			const joined = instance.render(container, "popup", { window: popup });
			await expect(instance.render(container, "popup")).rejects.toThrow(
				forgeFrameError("VALIDATION"),
			);
			await harness.bootstrapSuppliedPopupHost(POPUP_PROP_DEFINITIONS);
			await Promise.all([first, joined]);
		});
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
