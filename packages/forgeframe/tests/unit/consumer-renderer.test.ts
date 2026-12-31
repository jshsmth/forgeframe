import { afterEach, describe, expect, it, vi } from "vitest";
import { CONTEXT } from "@/constants";
import { ConsumerRenderer } from "@/core/consumer/renderer";
import type { NormalizedOptions } from "@/core/consumer/types";
import { forgeFrameError } from "../forgeframe-error";

function createRenderer(
	options: Partial<NormalizedOptions<Record<string, unknown>>> = {},
): ConsumerRenderer<Record<string, unknown>> {
	const dimensions = { width: 320, height: 180 };
	const normalizedOptions: NormalizedOptions<Record<string, unknown>> = {
		tag: "consumer-renderer-test",
		url: "https://host.example.com/widget",
		props: {},
		context: CONTEXT.IFRAME,
		dimensions,
		initTimeout: 1000,
		fadeDuration: 150,
		...options,
	};

	return new ConsumerRenderer(
		normalizedOptions,
		"renderer-test-uid",
		() => ({}),
		() => (options.dimensions as typeof dimensions) ?? dimensions,
		{
			close: vi.fn().mockResolvedValue(undefined),
			focus: vi.fn().mockResolvedValue(undefined),
		},
	);
}

/** Prerenders into a mount attached to the page. */
async function prerenderInto(options?: Parameters<typeof createRenderer>[0]) {
	const mount = document.createElement("div");
	document.body.appendChild(mount);
	const renderer = createRenderer(options);
	renderer.container = mount;
	await renderer.prerender(
		() => "renderer-test-frame",
		() => undefined,
	);
	return { mount, renderer };
}

afterEach(() => {
	document.body.innerHTML = "";
	document.getElementById("forgeframe-spinner-style")?.remove();
});

describe("ConsumerRenderer teardown", () => {
	it("should remove renderer-owned wrapper containers on destroy", async () => {
		const { mount, renderer } = await prerenderInto();

		expect(
			mount.querySelector("#forgeframe-container-renderer-test-uid"),
		).toBeInstanceOf(HTMLElement);

		renderer.destroy(null);

		expect(mount.childElementCount).toBe(0);
		expect(renderer.container).toBeNull();
	});

	it("should preserve caller-owned containers on destroy", async () => {
		const { mount, renderer } = await prerenderInto({
			containerTemplate: ({ container }) => container,
			prerenderTemplate: () => null,
		});

		expect(mount.querySelector("iframe")).toBeInstanceOf(HTMLIFrameElement);

		renderer.destroy(null);

		expect(document.body.contains(mount)).toBe(true);
		expect(mount.childElementCount).toBe(0);
	});
});

/** The element of a cloned `<template>`, whose parent is the cloned fragment. */
function fromTemplate(html: string): HTMLElement {
	const template = document.createElement("template");
	template.innerHTML = html;
	const fragment = template.content.cloneNode(true) as DocumentFragment;
	return fragment.firstElementChild as HTMLElement;
}

describe("ConsumerRenderer elements from a cloned <template>", () => {
	it("removes a container on destroy", async () => {
		const overlay = fromTemplate("<div class='overlay'></div>");
		const { mount, renderer } = await prerenderInto({
			containerTemplate: () => overlay,
		});
		expect(overlay.parentNode).toBe(mount);

		renderer.destroy(null);

		expect(mount.childElementCount).toBe(0);
	});

	it("shows the loading content of an iframe", async () => {
		const loader = fromTemplate("<p>Loading</p>");
		const { mount } = await prerenderInto({ prerenderTemplate: () => loader });
		expect(mount.contains(loader)).toBe(true);
	});

	it("leaves an element where the page placed it, also in a shadow root", async () => {
		const host = document.createElement("div");
		const shadow = host.attachShadow({ mode: "open" });
		const loader = document.createElement("p");
		const { renderer } = await prerenderInto({
			prerenderTemplate: () => {
				shadow.append(loader);
				return loader;
			},
		});
		expect(loader.parentNode).toBe(shadow);
		renderer.destroy(null);
	});
});

describe("ConsumerRenderer container resolution", () => {
	it("resolves a selector to the matching element", () => {
		const container = document.createElement("div");
		container.id = "resolve-container-target";
		document.body.appendChild(container);

		expect(createRenderer().resolveContainer("#resolve-container-target")).toBe(
			container,
		);
	});
});

describe("ConsumerRenderer percentage dimensions", () => {
	const dimensions = { width: "50%", height: "calc(100% - 20px)" };
	const size = ({ style }: HTMLElement) => [style.width, style.height];

	it("fills the default wrapper, which already has the percentage", async () => {
		const { mount, renderer } = await prerenderInto({ dimensions });
		const wrapper = mount.firstElementChild as HTMLElement;
		const loader = renderer.prerenderElement as HTMLElement;
		const frame = renderer.iframe as HTMLIFrameElement;

		expect([wrapper, loader, frame].map(size)).toEqual([
			["50%", "calc(100% - 20px)"],
			["100%", "100%"],
			["100%", "100%"],
		]);

		renderer.resize({ width: "25%", height: 90 }, null);

		expect([wrapper, loader, frame].map(size)).toEqual([
			["25%", "90px"],
			["100%", "90px"],
			["100%", "90px"],
		]);
	});

	it("resizes an iframe the page moved out of the wrapper by the percentage", async () => {
		const { renderer } = await prerenderInto({ dimensions });
		const frame = renderer.iframe as HTMLIFrameElement;
		document.body.append(frame);

		renderer.resize({ width: "25%", height: 90 }, null);

		expect(size(frame)).toEqual(["25%", "90px"]);
	});

	it("keeps the percentage on an iframe in the caller's own container", async () => {
		const { renderer } = await prerenderInto({
			dimensions,
			containerTemplate: () => null,
		});
		const frame = renderer.iframe as HTMLIFrameElement;

		expect(size(frame)).toEqual(["50%", "calc(100% - 20px)"]);

		renderer.resize({ width: "25%", height: 90 }, null);

		expect(size(frame)).toEqual(["25%", "90px"]);
	});
});

describe("ConsumerRenderer iframe alignment", () => {
	const verticalAlign = async (
		options?: Parameters<typeof createRenderer>[0],
	) => (await prerenderInto(options)).renderer.iframe?.style.verticalAlign;

	it("aligns the iframe in the default container only, and lets style win", async () => {
		expect(await verticalAlign()).toBe("top");
		expect(await verticalAlign({ style: { verticalAlign: "middle" } })).toBe(
			"middle",
		);
		expect(await verticalAlign({ containerTemplate: () => null })).toBe("");
	});
});

describe("ConsumerRenderer resize", () => {
	const size = ({ style }: HTMLElement) => [style.width, style.height];
	const resized = { width: 400, height: 220 };

	it("resizes the default wrapper and loader with the iframe", async () => {
		const { mount, renderer } = await prerenderInto();
		const loader = renderer.prerenderElement as HTMLElement;

		expect(renderer.resize(resized, null)).toBe("resized");

		const wrapper = mount.firstElementChild as HTMLElement;
		const frame = mount.querySelector("iframe") as HTMLIFrameElement;
		expect([wrapper, loader, frame].map(size)).toEqual([
			["400px", "220px"],
			["400px", "220px"],
			["400px", "220px"],
		]);
	});

	it("resizes the wrapper and iframe after the loader is gone", async () => {
		vi.useFakeTimers();
		try {
			const { mount, renderer } = await prerenderInto();
			const completion = renderer.completePrerender();
			await vi.advanceTimersByTimeAsync(1000);
			await completion;
			expect(renderer.prerenderElement).toBeNull();

			expect(renderer.resize(resized, null)).toBe("resized");

			const wrapper = mount.firstElementChild as HTMLElement;
			const frame = mount.querySelector("iframe") as HTMLIFrameElement;
			expect([wrapper, frame].map(size)).toEqual([
				["400px", "220px"],
				["400px", "220px"],
			]);
		} finally {
			vi.useRealTimers();
		}
	});

	it("leaves custom wrapper and loader sizes to the caller", async () => {
		const sized = (tag: string) => {
			const element = document.createElement(tag);
			Object.assign(element.style, { width: "50vw", height: "50vh" });
			return element;
		};
		const wrapper = sized("section");
		const loader = sized("p");
		const { mount, renderer } = await prerenderInto({
			containerTemplate: () => wrapper,
			prerenderTemplate: () => loader,
		});

		expect(renderer.resize(resized, null)).toBe("resized");

		const frame = mount.querySelector("iframe") as HTMLIFrameElement;
		expect([wrapper, loader, frame].map(size)).toEqual([
			["50vw", "50vh"],
			["50vw", "50vh"],
			["400px", "220px"],
		]);
	});

	it("resizes only the iframe when templates add no elements", async () => {
		const { mount, renderer } = await prerenderInto({
			containerTemplate: () => null,
			prerenderTemplate: () => null,
		});

		expect(renderer.resize(resized, null)).toBe("resized");

		expect(size(mount)).toEqual(["", ""]);
		expect(size(mount.querySelector("iframe") as HTMLIFrameElement)).toEqual([
			"400px",
			"220px",
		]);
	});
});

describe("ConsumerRenderer popup loading completion", () => {
	it.each(["default", "custom", "null"])(
		"should remove %s loading content while preserving the caller mount",
		async (template) => {
			const mount = document.createElement("div");
			const sibling = document.createElement("button");
			mount.appendChild(sibling);
			document.body.appendChild(mount);
			const shell = document.createElement("section");
			const control = document.createElement("button");
			shell.appendChild(control);
			const renderer = createRenderer({
				context: CONTEXT.POPUP,
				...(template === "custom"
					? {
							containerTemplate: ({ prerenderFrame }) => {
								if (prerenderFrame) shell.appendChild(prerenderFrame);
								return shell;
							},
						}
					: {}),
				...(template === "null" ? { prerenderTemplate: () => null } : {}),
			});
			renderer.container = mount;
			await renderer.prerender(
				() => "popup-loading",
				() => undefined,
			);
			expect(renderer.iframe).toBeNull();
			const loader = renderer.prerenderElement;
			await renderer.completePrerender();
			expect(renderer.prerenderElement).toBeNull();
			expect(loader?.isConnected ?? false).toBe(false);
			expect(mount.contains(sibling)).toBe(true);
			expect(renderer.container).toBe(template === "custom" ? shell : mount);
			if (template === "custom") {
				expect(mount.contains(shell)).toBe(true);
				expect(shell.contains(control)).toBe(true);
			} else {
				expect([...mount.children]).toEqual([sibling]);
			}
			await renderer.completePrerender();
			renderer.destroy(null);
			renderer.destroy(null);
			expect(mount.isConnected).toBe(true);
			expect(mount.contains(sibling)).toBe(true);
			expect(shell.isConnected).toBe(false);
		},
	);

	it("should keep completion safe when removing the loader triggers teardown", async () => {
		const { mount, renderer } = await prerenderInto({
			context: CONTEXT.POPUP,
		});
		const loader = renderer.prerenderElement;
		if (!loader) throw new Error("Missing popup loader");
		vi.spyOn(loader, "remove").mockImplementationOnce(() =>
			renderer.destroy(null),
		);
		await renderer.completePrerender();
		expect(renderer.container).toBeNull();
		expect(mount.children).toHaveLength(0);
	});
});

describe("ConsumerRenderer configured iframe loading styles", () => {
	it.each([
		[undefined, "none"],
		["eager", "none"],
		["lazy", "block"],
	] as const)(
		"conceals loading %s frames with display %s and restores caller styles",
		async (loading, display) => {
			vi.useFakeTimers();
			const mount = document.createElement("div");
			document.body.appendChild(mount);
			const renderer = createRenderer({
				attributes: { loading },
				style: { display: "block" },
				containerTemplate: ({ container }) => container,
			});
			renderer.container = mount;
			const createFrame = renderer.createIframeElement.bind(renderer);
			vi.spyOn(renderer, "createIframeElement").mockImplementation((name) =>
				// jsdom does not reflect the iframe loading attribute as a property.
				Object.defineProperty(createFrame(name), "loading", {
					value: loading ?? "eager",
				}),
			);
			try {
				await renderer.prerender(
					() => "loading-layout",
					() => undefined,
				);
				const frame = renderer.iframe;
				if (!frame) throw new Error("Missing iframe");
				expect(frame.style.display).toBe(display);
				expect(frame.style.visibility).toBe("hidden");
				const completion = renderer.completePrerender();
				await vi.advanceTimersByTimeAsync(1000);
				await completion;
				expect(frame.style.display).toBe("block");
				expect(frame.style.visibility).toBe("visible");
			} finally {
				renderer.destroy(null);
				vi.useRealTimers();
			}
		},
	);

	it.each(["show", "hide"] as const)(
		"keeps %s() from before a popup default is overridden with an iframe",
		async (control) => {
			const mount = document.createElement("div");
			document.body.appendChild(mount);
			const renderer = createRenderer({ context: CONTEXT.POPUP });
			renderer.context = CONTEXT.POPUP;
			renderer[control]();
			renderer.context = CONTEXT.IFRAME;
			renderer.container = mount;
			await renderer.prerender(
				() => "renderer-test-frame",
				() => undefined,
			);

			const frame = mount.querySelector("iframe");
			expect(frame?.style.visibility).toBe(
				control === "hide" ? "hidden" : "visible",
			);
			await renderer.completePrerender();
			expect(frame?.style.display === "none").toBe(control === "hide");
		},
	);

	it.each(["show", "hide"] as const)(
		"retains an eager frame %s requested before creation through loading completion",
		async (control) => {
			vi.useFakeTimers();
			const mount = document.createElement("div");
			document.body.appendChild(mount);
			const renderer = createRenderer({ style: { display: "block" } });
			renderer.container = mount;
			renderer[control]();
			try {
				await renderer.prerender(
					() => "early-eager-control",
					() => undefined,
				);
				const frame = renderer.iframe;
				if (!frame) throw new Error("Missing iframe");
				expect(frame.style.display).toBe(control === "hide" ? "none" : "block");
				expect(frame.style.visibility).toBe(
					control === "hide" ? "hidden" : "visible",
				);
				const completion = renderer.completePrerender();
				await vi.advanceTimersByTimeAsync(1000);
				await completion;
				expect(frame.style.display).toBe(control === "hide" ? "none" : "block");
				expect(frame.style.visibility).toBe(
					control === "hide" ? "hidden" : "visible",
				);
			} finally {
				renderer.destroy(null);
				vi.useRealTimers();
			}
		},
	);

	it.each([
		["visibility", "hidden"],
		["display", "none"],
		["display", "block"],
		["opacity", "0"],
		["opacity", "0.25"],
		["transition", "transform 2s"],
	] as const)(
		"retains configured %s: %s while completing the loading transition",
		async (property, value) => {
			vi.useFakeTimers();
			try {
				const { renderer } = await prerenderInto({
					style: { [property]: value },
				});
				const frame = renderer.iframe;
				if (!frame) throw new Error("Missing iframe");
				const completion = renderer.completePrerender();
				// Sample after loader removal, when an unconditional frame fade used
				// to override configured concealment, opacity, display and transition.
				await vi.advanceTimersByTimeAsync(151);
				expect(frame.style.getPropertyValue(property)).toBe(value);
				await vi.advanceTimersByTimeAsync(1000);
				await completion;
				expect(frame.style.getPropertyValue(property)).toBe(value);
				expect(renderer.prerenderElement).toBeNull();
				renderer.destroy(null);
			} finally {
				vi.useRealTimers();
			}
		},
	);
});

describe("ConsumerRenderer submitBodyForm", () => {
	it("should create a hidden POST form, submit it, and remove it afterwards", () => {
		const mountContainer = document.createElement("div");
		document.body.appendChild(mountContainer);

		const renderer = createRenderer();
		renderer.container = mountContainer;

		const submitSpy = vi
			.spyOn(HTMLFormElement.prototype, "submit")
			.mockImplementation(() => undefined);

		const params = new URLSearchParams({
			token: "abc123",
			mode: "popup",
		});

		renderer.submitBodyForm(
			"forgeframe-target",
			"https://host.example.com/widget?mode=popup",
			params,
		);

		expect(submitSpy).toHaveBeenCalledTimes(1);

		const submittedForm = submitSpy.mock.instances[0] as HTMLFormElement;
		expect(submittedForm.method).toBe("post");
		expect(submittedForm.action).toBe(
			"https://host.example.com/widget?mode=popup",
		);
		expect(submittedForm.target).toBe("forgeframe-target");
		expect(submittedForm.style.display).toBe("none");
		expect(
			Array.from(submittedForm.querySelectorAll("input")).map((input) => ({
				name: input.name,
				value: input.value,
			})),
		).toEqual([
			{ name: "token", value: "abc123" },
			{ name: "mode", value: "popup" },
		]);
		expect(document.body.querySelector("form")).toBeNull();
	});

	it("removes the transient form when native submission throws", () => {
		const renderer = createRenderer();
		const failure = new Error("submission failed");
		vi.spyOn(HTMLFormElement.prototype, "submit").mockImplementation(() => {
			throw failure;
		});
		expect(() =>
			renderer.submitBodyForm(
				"target",
				"https://host.example/widget",
				new URLSearchParams({ token: "abc123" }),
			),
		).toThrow(failure);
		expect(document.querySelector("form")).toBeNull();
	});

	it("submits through the mount document's form prototype", () => {
		const iframe = document.createElement("iframe");
		document.body.appendChild(iframe);
		const doc = iframe.contentDocument;
		if (!doc) throw new Error("Missing iframe document");
		const mount = doc.createElement("div");
		doc.body.appendChild(mount);
		const renderer = createRenderer();
		renderer.container = mount;
		const prototype = Object.getPrototypeOf(
			doc.createElement("form"),
		) as HTMLFormElement;
		const submit = vi
			.spyOn(prototype, "submit")
			.mockImplementation(() => undefined);
		renderer.submitBodyForm(
			"target",
			"https://host.example/widget",
			new URLSearchParams({ token: "abc123" }),
		);
		expect(submit).toHaveBeenCalledTimes(1);
		expect(doc.querySelector("form")).toBeNull();
	});

	it("should throw when no document root is available for form submission", () => {
		const renderer = createRenderer();
		const rootless = document.implementation.createHTMLDocument();
		rootless.documentElement.remove();
		renderer.container = rootless.createElement("div");

		expect(() =>
			renderer.submitBodyForm(
				"forgeframe-target",
				"https://host.example.com/widget",
				new URLSearchParams({ token: "abc123" }),
			),
		).toThrow(
			forgeFrameError(
				"VALIDATION",
				"Document root is unavailable for bodyParam form submission",
			),
		);
	});
});
