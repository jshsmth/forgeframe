/**
 * Unit tests for cross-window helpers in `@/window/helpers`.
 *
 * Covers domain matching, opener/consumer lookup.
 */
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	getConsumer,
	getOpener,
	getOrigin,
	isWindowClosed,
	matchOrigin,
	waitForWindowFocus,
} from "@/window/helpers";
import { createFrameWindow } from "../frame-window";

/** The test window, except that reading `key` calls `read`. */
function windowWith<K extends keyof Window>(
	key: K,
	read: () => Window[K],
): Window {
	return new Proxy(window, {
		get: (target, property) =>
			property === key ? read() : Reflect.get(target, property),
	});
}

/** A window whose `key` throws on read, as it does across origins. */
function crossOriginWindow(key: keyof Window): Window {
	return windowWith(key, () => {
		throw new Error("Cross-origin access denied");
	});
}

describe("getOrigin", () => {
	it("should return current window origin", () => {
		const domain = getOrigin(window);
		expect(domain).toBe(window.location.origin);
	});

	it("should return empty string for cross-origin window", () => {
		const crossOriginWin = crossOriginWindow("location");

		expect(getOrigin(crossOriginWin)).toBe("");
	});
});

describe("matchOrigin", () => {
	it('should match wildcard "*"', () => {
		expect(matchOrigin("*", "https://example.com")).toBe(true);
	});

	it("should match exact string", () => {
		expect(matchOrigin("https://example.com", "https://example.com")).toBe(
			true,
		);
		expect(matchOrigin("https://example.com", "https://other.com")).toBe(false);
	});

	it("should match wildcard string patterns", () => {
		expect(
			matchOrigin("https://*.example.com", "https://sub.example.com"),
		).toBe(true);
		// Only leading labels may be wildcards.
		expect(
			matchOrigin("https://api.*.example.com", "https://api.us.example.com"),
		).toBe(false);
		expect(matchOrigin("https://*example.com", "https://evilexample.com")).toBe(
			false,
		);
		expect(matchOrigin("https://*.example.com", "https://example.com")).toBe(
			false,
		);
		expect(matchOrigin("https://*.example.com", "https://evil.com")).toBe(
			false,
		);
	});

	it("should match a RegExp from another window", () => {
		const pattern: RegExp = runInNewContext("/^https:\\/\\/a\\.test$/g");
		expect(matchOrigin(pattern, "https://a.test")).toBe(true);
		expect(matchOrigin([pattern], "https://b.test")).toBe(false);
	});

	it("should match RegExp", () => {
		expect(matchOrigin(/example\.com$/, "https://example.com")).toBe(true);
		expect(matchOrigin(/example\.com$/, "https://sub.example.com")).toBe(true);
		expect(matchOrigin(/example\.com$/, "https://other.com")).toBe(false);
	});

	it("should handle global RegExp patterns consistently", () => {
		const pattern = /example\.com$/g;

		expect(matchOrigin(pattern, "https://example.com")).toBe(true);
		expect(matchOrigin(pattern, "https://example.com")).toBe(true);
	});

	it("should handle mixed array patterns", () => {
		const patterns = ["https://exact.com", /\.trusted\.com$/];

		expect(matchOrigin(patterns, "https://exact.com")).toBe(true);
		expect(matchOrigin(patterns, "https://sub.trusted.com")).toBe(true);
		expect(matchOrigin(patterns, "https://untrusted.com")).toBe(false);
	});

	it("should return false for invalid pattern type", () => {
		// @ts-expect-error a non-pattern value reaching the matcher must deny, not match.
		expect(matchOrigin(123, "https://example.com")).toBe(false);
	});

	it("never matches the opaque origin, even with match-all patterns", () => {
		expect(matchOrigin("*", "null")).toBe(false);
		expect(matchOrigin(/.*/, "null")).toBe(false);
		expect(matchOrigin("null", "null")).toBe(false);
		expect(matchOrigin(["*", /^null$/], "null")).toBe(false);
	});
});

describe("isWindowClosed", () => {
	it("should return true for null window", () => {
		expect(isWindowClosed(null)).toBe(true);
	});

	it("should return false for open window", () => {
		const openWin = { closed: false } as Window;
		expect(isWindowClosed(openWin)).toBe(false);
	});

	it("should return true for closed window", () => {
		const closedWin = { closed: true } as Window;
		expect(isWindowClosed(closedWin)).toBe(true);
	});

	it("should return true when accessing closed throws", () => {
		const errorWin = crossOriginWindow("closed");

		expect(isWindowClosed(errorWin)).toBe(true);
	});
});

describe("getOpener", () => {
	it("should return null for window without opener", () => {
		const win = { opener: null } as Window;
		expect(getOpener(win)).toBeNull();
	});

	it("should return opener when available", () => {
		const openerWin = {} as Window;
		const win = { opener: openerWin } as Window;
		expect(getOpener(win)).toBe(openerWin);
	});

	it("should return null on cross-origin error", () => {
		const win = crossOriginWindow("opener");

		expect(getOpener(win)).toBeNull();
	});
});

describe("getConsumer", () => {
	it("should return null for top-level window", () => {
		const win = createFrameWindow();
		// A detached window's parent is null, which lib.dom's type omits.
		Object.defineProperty(win, "parent", { value: null });
		expect(getConsumer(win)).toBeNull();
	});

	it("should return null when parent is self", () => {
		const win = {} as Window;
		(win as { parent: Window }).parent = win;
		expect(getConsumer(win)).toBeNull();
	});

	it("should return consumer when in iframe", () => {
		const consumerWin = {} as Window;
		const win = { parent: consumerWin } as Window;
		expect(getConsumer(win)).toBe(consumerWin);
	});

	it("should return null on cross-origin error", () => {
		const win = crossOriginWindow("parent");

		expect(getConsumer(win)).toBeNull();
	});
});

describe("waitForWindowFocus", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	/** Reports whether the wait is over, without ending it. */
	function startWait() {
		const wait = { over: false };
		void waitForWindowFocus(window, 500, true).then(() => {
			wait.over = true;
		});
		return wait;
	}

	it("waits for a focused iframe that still loads to be displayed", async () => {
		vi.useFakeTimers();
		vi.spyOn(document, "hasFocus").mockReturnValue(true);
		vi.stubGlobal("innerWidth", 0);
		vi.stubGlobal("innerHeight", 0);
		let onLayout = (): void => undefined;
		const disconnect = vi.fn();
		vi.stubGlobal(
			"ResizeObserver",
			class {
				constructor(callback: () => void) {
					onLayout = callback;
				}
				observe = vi.fn();
				disconnect = disconnect;
			},
		);

		const wait = startWait();
		onLayout();
		await vi.advanceTimersByTimeAsync(100);
		expect(wait.over).toBe(false);

		vi.stubGlobal("innerWidth", 320);
		onLayout();
		await vi.advanceTimersByTimeAsync(0);
		expect(wait.over).toBe(true);
		expect(disconnect).toHaveBeenCalledOnce();
		expect(vi.getTimerCount()).toBe(0);
	});

	it("gives up after the timeout when the iframe stays concealed", async () => {
		vi.useFakeTimers();
		vi.spyOn(document, "hasFocus").mockReturnValue(true);
		vi.stubGlobal("innerWidth", 0);
		vi.stubGlobal("innerHeight", 0);

		const wait = startWait();
		await vi.advanceTimersByTimeAsync(499);
		expect(wait.over).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		expect(wait.over).toBe(true);
	});

	it("does not wait when the window has focus and a layout", async () => {
		vi.spyOn(document, "hasFocus").mockReturnValue(true);
		const wait = startWait();
		await Promise.resolve();
		await Promise.resolve();
		expect(wait.over).toBe(true);
	});
});
