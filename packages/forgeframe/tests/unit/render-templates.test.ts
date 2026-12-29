/**
 * Unit tests for render template helpers in `@/render/templates`.
 *
 * Covers DOM template creation, dimension/style application, spinner style injection, and the prerender swap transition.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	applyDimensions,
	defaultContainerTemplate,
	defaultPrerenderTemplate,
	swapPrerenderContent,
} from "@/render/templates";
import type { Dimensions, TemplateContext } from "@/types";

type TestContext = TemplateContext<Record<string, unknown>> & {
	cspNonce?: string;
};

/** The context a template receives, with defaults for what a test leaves out. */
function templateContext(overrides: Partial<TestContext> = {}): TestContext {
	return {
		doc: document,
		context: "iframe",
		container: document.createElement("div"),
		frame: null,
		prerenderFrame: null,
		close: async () => {},
		focus: async () => {},
		dimensions: { width: 400, height: 300 },
		uid: "test-uid",
		tag: "test",
		props: {},
		...overrides,
	};
}

describe("render template helpers", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		document.getElementById("forgeframe-spinner-style")?.remove();
	});

	afterEach(() => {
		vi.useRealTimers();
		document.getElementById("forgeframe-spinner-style")?.remove();
	});

	describe("defaultContainerTemplate", () => {
		it("should create a container div with correct attributes", () => {
			const container = defaultContainerTemplate(
				templateContext({ uid: "test-uid-123", tag: "my-component" }),
			);

			expect(container.tagName).toBe("DIV");
			expect(container.id).toBe("forgeframe-container-test-uid-123");
			expect(container.getAttribute("data-forgeframe-tag")).toBe(
				"my-component",
			);
		});

		it("should apply numeric dimensions as pixels", () => {
			const container = defaultContainerTemplate(templateContext());

			expect(container.style.width).toBe("400px");
			expect(container.style.height).toBe("300px");
		});

		it("should apply string dimensions as-is", () => {
			const container = defaultContainerTemplate(
				templateContext({ dimensions: { width: "100%", height: "50vh" } }),
			);

			expect(container.style.width).toBe("100%");
			expect(container.style.height).toBe("50vh");
		});

		it("should apply correct base styles", () => {
			const container = defaultContainerTemplate(templateContext());

			expect(container.style.display).toBe("inline-block");
			expect(container.style.position).toBe("relative");
			expect(container.style.overflow).toBe("hidden");
		});
	});

	describe("defaultPrerenderTemplate", () => {
		it("should create a wrapper with spinner", () => {
			const wrapper = defaultPrerenderTemplate(templateContext());

			expect(wrapper.tagName).toBe("DIV");
			expect(wrapper.children.length).toBe(1); // spinner
		});

		it("should apply dimensions to wrapper", () => {
			const wrapper = defaultPrerenderTemplate(
				templateContext({ dimensions: { width: 500, height: 400 } }),
			);

			expect(wrapper.style.width).toBe("500px");
			expect(wrapper.style.height).toBe("400px");
		});

		it("should have correct positioning styles", () => {
			const wrapper = defaultPrerenderTemplate(templateContext());

			expect(wrapper.style.position).toBe("absolute");
			expect(wrapper.style.top).toBe("0px");
			expect(wrapper.style.left).toBe("0px");
			expect(wrapper.style.zIndex).toBe("100");
		});

		it("should apply CSP nonce to style element when provided", () => {
			const wrapper = defaultPrerenderTemplate(
				templateContext({ cspNonce: "my-nonce-123" }),
			);
			const styleElement = document.getElementById("forgeframe-spinner-style");

			expect(styleElement?.getAttribute("nonce")).toBe("my-nonce-123");
			expect(wrapper.querySelector("style")).toBeNull();
		});

		it("keeps the spinner style when a header CSP hides its nonce attribute", () => {
			defaultPrerenderTemplate(templateContext({ cspNonce: "page-nonce" }));
			const style = document.getElementById("forgeframe-spinner-style");
			// Browsers blank the attribute under a header CSP and keep the property.
			vi.spyOn(HTMLStyleElement.prototype, "getAttribute").mockReturnValue("");

			defaultPrerenderTemplate(templateContext({ cspNonce: "page-nonce" }));

			expect(document.getElementById("forgeframe-spinner-style")).toBe(style);
			vi.restoreAllMocks();
		});

		it("should replace existing spinner style when nonce changes", () => {
			const staleStyle = document.createElement("style");
			staleStyle.id = "forgeframe-spinner-style";
			staleStyle.textContent =
				"@keyframes forgeframe-spin { to { transform: rotate(360deg); } }";
			document.head.appendChild(staleStyle);

			defaultPrerenderTemplate(templateContext({ cspNonce: "fresh-nonce" }));

			const styleElements = document.querySelectorAll(
				"#forgeframe-spinner-style",
			);
			expect(styleElements).toHaveLength(1);
			expect(styleElements[0]?.getAttribute("nonce")).toBe("fresh-nonce");
		});

		it("should include keyframe animation in style", () => {
			defaultPrerenderTemplate(templateContext());
			const styleElement = document.getElementById("forgeframe-spinner-style");

			expect(styleElement?.textContent).toContain("@keyframes forgeframe-spin");
		});

		it("keeps the spinner keyframes inside the loader in a shadow root", () => {
			const host = document.createElement("div");
			const container = document.createElement("div");
			host.attachShadow({ mode: "closed" }).append(container);

			const wrapper = defaultPrerenderTemplate(
				templateContext({ container, cspNonce: "shadow-nonce" }),
			);

			const style = wrapper.querySelector("style");
			expect(style?.textContent).toContain("@keyframes forgeframe-spin");
			expect(style?.getAttribute("nonce")).toBe("shadow-nonce");
			expect(document.getElementById("forgeframe-spinner-style")).toBeNull();
		});

		it("should inject spinner keyframes once per document", () => {
			const ctx = templateContext({ uid: "first" });

			defaultPrerenderTemplate(ctx);
			defaultPrerenderTemplate({ ...ctx, uid: "second" });

			const styleElements = document.querySelectorAll(
				"#forgeframe-spinner-style",
			);
			expect(styleElements).toHaveLength(1);
		});
	});

	describe("applyDimensions", () => {
		it("should apply only width when height is undefined", () => {
			const element = document.createElement("div");
			element.style.height = "100px";
			const dimensions: Dimensions = { width: 200 };

			applyDimensions(element, dimensions);

			expect(element.style.width).toBe("200px");
			expect(element.style.height).toBe("100px"); // unchanged
		});

		it("should apply only height when width is undefined", () => {
			const element = document.createElement("div");
			element.style.width = "100px";
			const dimensions: Dimensions = { height: 200 };

			applyDimensions(element, dimensions);

			expect(element.style.width).toBe("100px"); // unchanged
			expect(element.style.height).toBe("200px");
		});

		it("should handle string dimensions", () => {
			const element = document.createElement("div");
			const dimensions: Dimensions = { width: "50%", height: "auto" };

			applyDimensions(element, dimensions);

			expect(element.style.width).toBe("50%");
			expect(element.style.height).toBe("auto");
		});
	});

	describe("swapPrerenderContent", () => {
		it("should fade out and remove prerender element before revealing content", async () => {
			const container = document.createElement("div");
			const prerender = document.createElement("div");
			const actual = document.createElement("div");
			prerender.style.opacity = "1";
			actual.style.display = "none";

			container.append(prerender, actual);

			const swapPromise = swapPrerenderContent(
				prerender,
				actual,
				() => true,
				150,
			);

			expect(prerender.style.opacity).toBe("0");
			expect(prerender.style.transition).toBe("opacity 150ms ease-out");
			expect(actual.style.display).toBe("none");

			await vi.advanceTimersByTimeAsync(149);
			expect(container.contains(prerender)).toBe(true);

			await vi.advanceTimersByTimeAsync(1);

			expect(container.contains(prerender)).toBe(false);
			expect(actual.style.display).toBe("");

			vi.advanceTimersByTime(150);
			await swapPromise;
		});

		it("should set actual element to visible", async () => {
			const actual = document.createElement("div");
			actual.style.display = "none";
			actual.style.visibility = "hidden";

			const swapPromise = swapPrerenderContent(null, actual, () => true, 150);

			expect(actual.style.display).toBe("");
			expect(actual.style.visibility).toBe("visible");

			vi.advanceTimersByTime(150);
			await swapPromise;
		});

		it("should fade in actual element and resolve after the fade duration", async () => {
			const actual = document.createElement("div");
			let resolved = false;

			void swapPrerenderContent(null, actual, () => true, 150).then(() => {
				resolved = true;
			});

			// Should only need fadeIn time (no fadeOut)
			expect(actual.style.opacity).toBe("1");
			expect(actual.style.transition).toBe("opacity 150ms ease-in");

			await vi.advanceTimersByTimeAsync(149);
			expect(resolved).toBe(false);

			await vi.advanceTimersByTimeAsync(1);
			expect(resolved).toBe(true);
		});

		it("should apply the starting opacity with no transition active", async () => {
			const actual = document.createElement("div");
			actual.style.visibility = "hidden";
			const atReflow: string[] = [];
			Object.defineProperty(actual, "offsetHeight", {
				get: () => {
					atReflow.push(actual.style.opacity, actual.style.transition);
					return 0;
				},
			});

			const swapPromise = swapPrerenderContent(null, actual, () => true, 150);

			expect(atReflow).toEqual(["0", "none"]);
			expect(actual.style.opacity).toBe("1");
			expect(actual.style.transition).toBe("opacity 150ms ease-in");

			vi.advanceTimersByTime(150);
			await swapPromise;
		});

		it("should keep the opacity of already shown content and still wait the fade duration", async () => {
			const prerender = document.createElement("div");
			const actual = document.createElement("div");
			let resolved = false;

			void swapPrerenderContent(prerender, actual, () => true, 150).then(() => {
				resolved = true;
			});
			// Shown while the loading content fades out.
			actual.style.visibility = "visible";

			await vi.advanceTimersByTimeAsync(299);
			expect(actual.style.opacity).toBe("");
			expect(actual.style.transition).toBe("");
			expect(resolved).toBe(false);

			await vi.advanceTimersByTimeAsync(1);
			expect(resolved).toBe(true);
		});

		it("should fade in visible content that still has no layout box", async () => {
			const actual = document.createElement("div");
			actual.style.display = "none";
			actual.style.visibility = "visible";

			const swapPromise = swapPrerenderContent(null, actual, () => true, 150);

			expect(actual.style.display).toBe("");
			expect(actual.style.transition).toBe("opacity 150ms ease-in");

			vi.advanceTimersByTime(150);
			await swapPromise;
		});

		it("should leave the content hidden when shouldShow declines after the fade out", async () => {
			const prerender = document.createElement("div");
			const actual = document.createElement("div");
			actual.style.display = "none";
			let show = true;

			const swapPromise = swapPrerenderContent(
				prerender,
				actual,
				() => show,
				150,
			);
			show = false;

			vi.advanceTimersByTime(150);
			await swapPromise;

			expect(prerender.isConnected).toBe(false);
			expect(actual.style.display).toBe("none");
			expect(actual.style.opacity).toBe("");
		});
	});
});
