/**
 * Unit tests for `@/render/iframe`.
 *
 * Covers iframe element configuration and destruction, visibility and sizing helpers, and attribute handling.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	createIframeElement,
	destroyIframe,
	ensureIframeBox,
	focusIframe,
	hideIframe,
	showIframe,
	watchIframeLoading,
	watchIframeRemoval,
} from "@/render/iframe";
import { forgeFrameError } from "../forgeframe-error";

describe("createIframeElement", () => {
	it("should create an unattached iframe with its name and dimensions", () => {
		const iframe = createIframeElement({
			name: "test-iframe",
			dimensions: { width: 400, height: 300 },
			sandbox: null,
		});

		expect(iframe.tagName).toBe("IFRAME");
		expect(iframe.name).toBe("test-iframe");
		expect(iframe.hasAttribute("src")).toBe(false);
		expect(iframe.isConnected).toBe(false);
		expect(iframe.style.width).toBe("400px");
		expect(iframe.style.height).toBe("300px");
	});

	it("skips style entries whose value is undefined", () => {
		const iframe = createIframeElement({
			name: "test-iframe",
			dimensions: { width: 100, height: 100 },
			sandbox: null,
			style: { "--brand": undefined, color: "red" },
		});

		// A custom property would otherwise store the literal "undefined".
		expect(iframe.style.getPropertyValue("--brand")).toBe("");
		expect(iframe.style.color).toBe("red");
	});

	it("keeps the dimensions a style attribute does not set", () => {
		const styled = (style: string) => {
			const iframe = createIframeElement({
				name: "test-iframe",
				dimensions: { width: 400, height: 300 },
				attributes: { style },
				sandbox: null,
			});
			const { width, height, border } = iframe.style;
			return { width, height, border };
		};

		expect(styled("border: 0px")).toEqual({
			width: "400px",
			height: "300px",
			border: "0px",
		});
		expect(styled("height: 180px")).toMatchObject({
			width: "400px",
			height: "180px",
		});
		expect(styled("width: 320px; height: 180px")).toMatchObject({
			width: "320px",
			height: "180px",
		});
	});

	it("should set default frame attributes", () => {
		const iframe = createIframeElement({
			name: "test-iframe",
			dimensions: { width: 100, height: 100 },
			sandbox: null,
		});

		expect(iframe.getAttribute("frameborder")).toBe("0");
		expect(iframe.getAttribute("allowtransparency")).toBe("true");
		expect(iframe.getAttribute("scrolling")).toBe("auto");
	});

	it("should apply custom attributes", () => {
		const iframe = createIframeElement({
			name: "test-iframe",
			dimensions: { width: 100, height: 100 },
			sandbox: null,
			attributes: {
				allow: "payment",
				title: "Payment Widget",
			},
		});

		expect(iframe.getAttribute("allow")).toBe("payment");
		expect(iframe.getAttribute("title")).toBe("Payment Widget");
	});

	it.each(["name", "src", "srcdoc"])(
		"should reject the reserved %s bootstrap attribute",
		(attribute) => {
			expect(() =>
				createIframeElement({
					name: "trusted-bootstrap",
					dimensions: { width: 100, height: 100 },
					sandbox: null,
					attributes: { [attribute]: "attacker-controlled" },
				}),
			).toThrow(
				forgeFrameError(
					"VALIDATION",
					`Iframe attribute "${attribute}" is managed by ForgeFrame`,
				),
			);
		},
	);

	it("should preserve unitless numeric styles and case-sensitive CSS variables", () => {
		const iframe = createIframeElement({
			name: "styled-frame",
			dimensions: { width: 100, height: 100 },
			sandbox: null,
			style: {
				zIndex: 10,
				lineHeight: 1.5,
				"--brandColor": "red",
				"--scaleFactor": 2,
				borderColor: "var(--brandColor)",
			},
		});

		expect(iframe.style.zIndex).toBe("10");
		expect(iframe.style.lineHeight).toBe("1.5");
		expect(iframe.style.getPropertyValue("--brandColor")).toBe("red");
		expect(iframe.style.getPropertyValue("--scaleFactor")).toBe("2");
		expect(iframe.style.borderColor).toBe("var(--brandColor)");
	});

	it("should skip undefined attributes", () => {
		const iframe = createIframeElement({
			name: "test-iframe",
			dimensions: { width: 100, height: 100 },
			sandbox: null,
			attributes: {
				title: undefined,
			},
		});

		expect(iframe.hasAttribute("title")).toBe(false);
	});

	it("should handle string dimensions", () => {
		const iframe = createIframeElement({
			name: "test-iframe",
			dimensions: { width: "100%", height: "auto" },
			sandbox: null,
		});

		expect(iframe.style.width).toBe("100%");
		expect(iframe.style.height).toBe("auto");
	});
});

describe("destroyIframe", () => {
	let container: HTMLDivElement;

	beforeEach(() => {
		container = document.createElement("div");
		document.body.appendChild(container);
	});

	afterEach(() => {
		container.remove();
	});

	function appendIframe(url: string): HTMLIFrameElement {
		const iframe = createIframeElement({
			name: "test",
			dimensions: { width: 100, height: 100 },
			sandbox: null,
		});
		container.appendChild(iframe);
		iframe.src = url;
		return iframe;
	}

	it("should remove iframe from DOM", () => {
		const iframe = appendIframe("about:blank");

		expect(container.contains(iframe)).toBe(true);

		destroyIframe(iframe);

		expect(container.contains(iframe)).toBe(false);
	});

	it("should set src to about:blank", () => {
		const iframe = appendIframe("https://example.com");

		destroyIframe(iframe);

		expect(iframe.src).toContain("about:blank");
	});
});

describe("showIframe", () => {
	it("should make iframe visible", () => {
		const iframe = document.createElement("iframe");
		iframe.style.display = "none";
		iframe.style.visibility = "hidden";

		showIframe(iframe);

		expect(iframe.style.display).toBe("");
		expect(iframe.style.visibility).toBe("visible");
	});

	it.each([
		["block", "important", "block", "important"],
		["none", "important", "", ""],
		["contents", "important", "", ""],
	])(
		"applies configured display %s",
		(value, priority, shown, shownPriority) => {
			const iframe = document.createElement("iframe");
			hideIframe(iframe);

			showIframe(iframe, { value, priority });

			expect(iframe.style.display).toBe(shown);
			expect(iframe.style.getPropertyPriority("display")).toBe(shownPriority);
			expect(iframe.style.visibility).toBe("visible");
		},
	);
});

describe("ensureIframeBox", () => {
	it.each([
		["the inline value causes it", "inline", ""],
		["a stylesheet causes it", "none", "var(--frame-display)"],
	])(
		"resolves a computed display of none when %s",
		(_cause, withoutInline, expected) => {
			const iframe = document.createElement("iframe");
			iframe.style.setProperty("display", "var(--frame-display)", "important");
			// jsdom does not cascade like a browser; the browser suite covers that.
			vi.spyOn(window, "getComputedStyle").mockReturnValue({
				get display() {
					return iframe.style.display ? "none" : withoutInline;
				},
			} as CSSStyleDeclaration);

			ensureIframeBox(iframe);

			expect(iframe.style.display).toBe(expected);
			expect(iframe.style.getPropertyPriority("display")).toBe(
				expected ? "important" : "",
			);
		},
	);
});

describe("hideIframe", () => {
	it("should hide iframe", () => {
		const iframe = document.createElement("iframe");
		iframe.style.display = "";
		iframe.style.visibility = "visible";

		hideIframe(iframe);

		expect(iframe.style.display).toBe("none");
		expect(iframe.style.visibility).toBe("hidden");
	});
});

describe("focusIframe", () => {
	let container: HTMLDivElement;

	beforeEach(() => {
		container = document.createElement("div");
		document.body.appendChild(container);
	});

	afterEach(() => {
		container.remove();
	});

	it("should call focus on iframe", () => {
		const iframe = document.createElement("iframe");
		container.appendChild(iframe);
		const focusSpy = vi.spyOn(iframe, "focus");

		focusIframe(iframe);

		expect(focusSpy).toHaveBeenCalled();
	});

	it("should not throw on cross-origin error", () => {
		const iframe = document.createElement("iframe");
		vi.spyOn(iframe, "focus").mockImplementation(() => {
			throw new Error("Cross-origin");
		});

		expect(() => focusIframe(iframe)).not.toThrow();
	});
});

describe("watchIframeRemoval", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
		document.body.replaceChildren();
	});

	it("reports an iframe that stays out of the document, once", () => {
		const iframe = document.createElement("iframe");
		document.body.append(iframe);
		const removed = vi.fn();
		watchIframeRemoval(iframe, removed);
		vi.advanceTimersByTime(5000);
		expect(removed).not.toHaveBeenCalled();

		iframe.remove();
		vi.advanceTimersByTime(999);
		expect(removed).not.toHaveBeenCalled();
		vi.advanceTimersByTime(10_000);
		expect(removed).toHaveBeenCalledOnce();
	});

	it("takes no longer in a background tab, where timers run once a second", () => {
		const iframe = document.createElement("iframe");
		const removed = vi.fn();
		// Each timer runs, but a second later than the last one.
		let now = 0;
		const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
		watchIframeRemoval(iframe, removed);
		for (let run = 0; run < 3; run++) {
			now += 1000;
			vi.advanceTimersToNextTimer();
		}
		clock.mockRestore();
		expect(removed).toHaveBeenCalledOnce();
	});

	it("allows any removal shorter than a second", () => {
		const iframe = document.createElement("iframe");
		document.body.append(iframe);
		const removed = vi.fn();
		watchIframeRemoval(iframe, removed);
		for (let move = 0; move < 20; move++) {
			vi.advanceTimersByTime(130);
			iframe.remove();
			vi.advanceTimersByTime(990);
			document.body.append(iframe);
		}
		vi.advanceTimersByTime(5000);
		expect(removed).not.toHaveBeenCalled();
	});

	it("stops when told to", () => {
		const iframe = document.createElement("iframe");
		const removed = vi.fn();
		watchIframeRemoval(iframe, removed)();
		vi.advanceTimersByTime(5000);
		expect(removed).not.toHaveBeenCalled();
	});
});

describe("watchIframeLoading", () => {
	let intersect: (isIntersecting: boolean) => void;
	const disconnect = vi.fn();

	beforeEach(() => {
		disconnect.mockClear();
		vi.stubGlobal(
			"IntersectionObserver",
			class {
				constructor(callback: (entries: object[]) => void) {
					intersect = (isIntersecting) => callback([{ isIntersecting }]);
				}
				observe = vi.fn();
				disconnect = disconnect;
			},
		);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		Reflect.deleteProperty(document, "prerendering");
	});

	/** jsdom has no `loading` property, so it is set as a browser reports it. */
	function createLazyFrame(documentUrl: string | null): HTMLIFrameElement {
		const iframe = document.createElement("iframe");
		Object.defineProperty(iframe, "loading", { value: "lazy" });
		Object.defineProperty(iframe, "contentDocument", {
			value: documentUrl === null ? null : { URL: documentUrl },
		});
		iframe.setAttribute("src", "https://host.example/");
		return iframe;
	}

	it("reports an eager iframe at once", () => {
		const onLoading = vi.fn();
		const iframe = document.createElement("iframe");
		iframe.setAttribute("src", "https://host.example/");
		watchIframeLoading(iframe, onLoading)();
		expect(onLoading).toHaveBeenCalledOnce();
	});

	it("reports a lazy iframe opened by POST at once", () => {
		const onLoading = vi.fn();
		const iframe = createLazyFrame(null);
		iframe.removeAttribute("src");
		watchIframeLoading(iframe, onLoading);
		expect(onLoading).toHaveBeenCalledOnce();
	});

	it("reports a lazy iframe at once where IntersectionObserver is missing", () => {
		vi.stubGlobal("IntersectionObserver", undefined);
		const onLoading = vi.fn();
		watchIframeLoading(createLazyFrame(null), onLoading);
		expect(onLoading).toHaveBeenCalledOnce();
	});

	it("reports a lazy iframe once when it comes into view", () => {
		const onLoading = vi.fn();
		const iframe = createLazyFrame(null);
		watchIframeLoading(iframe, onLoading);
		intersect(false);
		expect(onLoading).not.toHaveBeenCalled();

		intersect(true);
		iframe.dispatchEvent(new Event("load"));
		expect(onLoading).toHaveBeenCalledOnce();
		expect(disconnect).toHaveBeenCalledOnce();
	});

	it("reports a lazy iframe when its page loads, but not its blank document", () => {
		const onLoading = vi.fn();
		const blank = createLazyFrame("about:blank");
		watchIframeLoading(blank, onLoading);
		blank.dispatchEvent(new Event("load"));
		expect(onLoading).not.toHaveBeenCalled();

		const loaded = createLazyFrame(null);
		watchIframeLoading(loaded, onLoading);
		loaded.dispatchEvent(new Event("load"));
		expect(onLoading).toHaveBeenCalledOnce();
	});

	/** jsdom has no prerendering, so the page reports it as Chromium does. */
	function startPrerendering(): () => void {
		let prerendering = true;
		Object.defineProperty(document, "prerendering", {
			configurable: true,
			get: () => prerendering,
		});
		return () => {
			prerendering = false;
			document.dispatchEvent(new Event("prerenderingchange"));
		};
	}

	it("reports an eager iframe on a prerendered page once the page is opened", () => {
		const openPage = startPrerendering();
		const onLoading = vi.fn();
		const iframe = document.createElement("iframe");
		iframe.setAttribute("src", "https://host.example/");
		watchIframeLoading(iframe, onLoading);
		expect(onLoading).not.toHaveBeenCalled();

		openPage();
		expect(onLoading).toHaveBeenCalledOnce();
	});

	it("reports an iframe that loads while the page is prerendered", () => {
		const openPage = startPrerendering();
		const onLoading = vi.fn();
		const iframe = document.createElement("iframe");
		Object.defineProperty(iframe, "contentDocument", { value: null });
		watchIframeLoading(iframe, onLoading);
		iframe.dispatchEvent(new Event("load"));
		openPage();
		expect(onLoading).toHaveBeenCalledOnce();
	});

	it("reports a lazy iframe on an opened prerendered page when it comes into view", () => {
		const openPage = startPrerendering();
		const onLoading = vi.fn();
		watchIframeLoading(createLazyFrame(null), onLoading);
		openPage();
		expect(onLoading).not.toHaveBeenCalled();

		intersect(true);
		expect(onLoading).toHaveBeenCalledOnce();
	});

	it("stops on a prerendered page", () => {
		const openPage = startPrerendering();
		const onLoading = vi.fn();
		watchIframeLoading(document.createElement("iframe"), onLoading)();
		openPage();
		expect(onLoading).not.toHaveBeenCalled();
	});

	it("stops when told to", () => {
		const onLoading = vi.fn();
		const iframe = createLazyFrame(null);
		watchIframeLoading(iframe, onLoading)();
		iframe.dispatchEvent(new Event("load"));
		expect(onLoading).not.toHaveBeenCalled();
		expect(disconnect).toHaveBeenCalledOnce();
	});
});
