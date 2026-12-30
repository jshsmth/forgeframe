/**
 * Unit tests for `@/render/popup`.
 *
 * Covers popup open/focus/close/resize utilities, popup-block detection through `openPopup`, and the close watcher's polling and focus checks.
 */
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	type Mock,
	vi,
} from "vitest";
import {
	closePopup,
	focusPopup,
	mustOpenPopupDirectly,
	openPopup,
	readBlankPopupDocument,
	resizePopup,
	watchPopupClose,
} from "@/render/popup";
import { forgeFrameError } from "../forgeframe-error";
import { createFrameWindow } from "../frame-window";
import { requireValue } from "../require-value";

/** A real window whose `closed` reads `closed()`, open by default. */
function popupWindow(closed: () => boolean = () => false): Window {
	const win = createFrameWindow();
	Object.defineProperty(win, "closed", { get: closed });
	return win;
}

/** An open popup with a 400x300 outer size and a recorded `resizeTo`. */
function resizablePopup(): {
	win: Window;
	resizeTo: Mock<Window["resizeTo"]>;
} {
	const win = popupWindow();
	vi.spyOn(win, "outerWidth", "get").mockReturnValue(400);
	vi.spyOn(win, "outerHeight", "get").mockReturnValue(300);
	vi.spyOn(win, "innerWidth", "get").mockReturnValue(400);
	vi.spyOn(win, "innerHeight", "get").mockReturnValue(300);
	const resizeTo = vi.fn<Window["resizeTo"]>();
	win.resizeTo = resizeTo;
	return { win, resizeTo };
}

function throwAccessDenied(): never {
	throw new Error("Access denied");
}

describe("openPopup", () => {
	// vi.spyOn(window, "open") is restored by restoreMocks.
	it("should open popup with correct features", () => {
		const mockWin = popupWindow();

		vi.spyOn(window, "open").mockReturnValue(mockWin);

		const popup = openPopup({
			url: "https://example.com",
			name: "test-popup",
			dimensions: { width: 500, height: 600 },
		});

		expect(popup).toBe(mockWin);
		expect(window.open).toHaveBeenCalledWith(
			"https://example.com",
			"test-popup",
			expect.stringContaining("width=500"),
		);
		expect(window.open).toHaveBeenCalledWith(
			"https://example.com",
			"test-popup",
			expect.stringContaining("height=600"),
		);
	});

	it("should throw POPUP_BLOCKED when popup is blocked", () => {
		vi.spyOn(window, "open").mockReturnValue(null);

		expect(() =>
			openPopup({
				url: "https://example.com",
				name: "test-popup",
				dimensions: { width: 500, height: 600 },
			}),
		).toThrow(forgeFrameError("POPUP_BLOCKED"));
	});

	it.each([
		["closed", () => popupWindow(() => true)],
		["inaccessible", () => popupWindow(throwAccessDenied)],
	])(
		"should throw POPUP_BLOCKED for a %s popup window",
		(_label, createWin) => {
			vi.spyOn(window, "open").mockReturnValue(createWin());

			expect(() =>
				openPopup({
					url: "https://example.com",
					name: "test-popup",
					dimensions: { width: 500, height: 600 },
				}),
			).toThrow(forgeFrameError("POPUP_BLOCKED"));
		},
	);

	it("keeps a popup that has no size yet, as in WebKit just after it opens", () => {
		const win = popupWindow();
		vi.spyOn(win, "innerWidth", "get").mockReturnValue(0);
		vi.spyOn(win, "innerHeight", "get").mockReturnValue(0);
		win.close = vi.fn<Window["close"]>();
		vi.spyOn(window, "open").mockReturnValue(win);

		expect(
			openPopup({
				url: "https://example.com",
				name: "test-popup",
				dimensions: { width: 500, height: 600 },
			}),
		).toBe(win);
		expect(win.close).not.toHaveBeenCalled();
	});

	it("should handle string dimensions", () => {
		vi.spyOn(window, "open").mockReturnValue(popupWindow());

		openPopup({
			url: "https://example.com",
			name: "test-popup",
			dimensions: { width: "500px", height: "600px" },
		});

		const call = requireValue(vi.mocked(window.open).mock.calls[0]);
		const features = call[2] as string;

		expect(features).toContain("width=500");
		expect(features).toContain("height=600");
	});

	it("should use fallback for invalid dimensions", () => {
		vi.spyOn(window, "open").mockReturnValue(popupWindow());

		openPopup({
			url: "https://example.com",
			name: "test-popup",
			dimensions: { width: "invalid", height: "invalid" },
		});

		const call = requireValue(vi.mocked(window.open).mock.calls[0]);
		const features = call[2] as string;

		// Should use fallback of 500
		expect(features).toContain("width=500");
		expect(features).toContain("height=500");
	});
});

describe("mustOpenPopupDirectly", () => {
	it.each([
		["Apple Computer, Inc.", true],
		["Google Inc.", false],
		["", false],
	])("for the vendor %j is %s", (vendor, expected) => {
		const reported = vi
			.spyOn(navigator, "vendor", "get")
			.mockReturnValue(vendor);
		expect(mustOpenPopupDirectly()).toBe(expected);
		reported.mockRestore();
	});
});

describe("closePopup", () => {
	it("should close open popup", () => {
		const mockWin = popupWindow();
		const close = vi.fn<Window["close"]>();
		mockWin.close = close;

		closePopup(mockWin);

		expect(close).toHaveBeenCalled();
	});

	it("should not call close on already closed popup", () => {
		const mockWin = popupWindow(() => true);
		const close = vi.fn<Window["close"]>();
		mockWin.close = close;

		closePopup(mockWin);

		expect(close).not.toHaveBeenCalled();
	});

	it("should not throw when popup.close() throws due to access errors", () => {
		const mockWin = popupWindow();
		mockWin.close = throwAccessDenied;

		expect(() => closePopup(mockWin)).not.toThrow();
	});

	it("stops the popup's navigation before closing it", () => {
		const mockWin = popupWindow();
		const calls: string[] = [];
		mockWin.stop = () => calls.push("stop");
		mockWin.close = () => calls.push("close");

		closePopup(mockWin);

		expect(calls).toEqual(["stop", "close"]);
	});

	it("still closes a cross-origin popup, which refuses to stop", () => {
		const mockWin = popupWindow();
		const close = vi.fn<Window["close"]>();
		mockWin.stop = throwAccessDenied;
		mockWin.close = close;

		closePopup(mockWin);

		expect(close).toHaveBeenCalledOnce();
	});
});

describe("focusPopup", () => {
	it("should focus open popup", () => {
		const mockWin = popupWindow();
		const focus = vi.fn<Window["focus"]>();
		mockWin.focus = focus;

		focusPopup(mockWin);

		expect(focus).toHaveBeenCalled();
	});

	it("should not focus closed popup", () => {
		const mockWin = popupWindow(() => true);
		const focus = vi.fn<Window["focus"]>();
		mockWin.focus = focus;

		focusPopup(mockWin);

		expect(focus).not.toHaveBeenCalled();
	});

	it("should not throw when popup.focus() throws due to access errors", () => {
		const mockWin = popupWindow();
		mockWin.focus = throwAccessDenied;

		expect(() => focusPopup(mockWin)).not.toThrow();
	});
});

describe("watchPopupClose", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("should call callback when popup closes", () => {
		const callback = vi.fn();
		let isClosed = false;
		const mockWin = popupWindow(() => isClosed);

		watchPopupClose(mockWin, callback);

		// Not closed yet
		vi.advanceTimersByTime(100);
		expect(callback).not.toHaveBeenCalled();

		// Close popup; the second poll backs off to 150ms
		isClosed = true;
		vi.advanceTimersByTime(150);

		expect(callback).toHaveBeenCalledTimes(1);
	});

	it("should return cleanup function", () => {
		const callback = vi.fn();
		const mockWin = popupWindow();

		const cleanup = watchPopupClose(mockWin, callback);
		cleanup();

		// Simulate popup closing after cleanup
		vi.advanceTimersByTime(500);

		expect(callback).not.toHaveBeenCalled();
	});

	it("should call callback on access error (window inaccessible)", () => {
		const callback = vi.fn();
		const mockWin = popupWindow(() => {
			throw new Error("Cross-origin");
		});

		watchPopupClose(mockWin, callback);

		vi.advanceTimersByTime(100);

		expect(callback).toHaveBeenCalledTimes(1);
	});

	it("notices a close within 500ms however long the popup was open", () => {
		const callback = vi.fn();
		let isClosed = false;
		const mockWin = popupWindow(() => isClosed);

		watchPopupClose(mockWin, callback);

		vi.advanceTimersByTime(60_000);
		expect(vi.getTimerCount()).toBe(1);

		isClosed = true;
		vi.advanceTimersByTime(500);

		expect(callback).toHaveBeenCalledTimes(1);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("ignores focus while the popup is open, without disturbing the poll", () => {
		const callback = vi.fn();
		let isClosed = false;
		watchPopupClose(
			popupWindow(() => isClosed),
			callback,
		);

		vi.advanceTimersByTime(60);
		window.dispatchEvent(new Event("focus"));

		expect(callback).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(1);

		// The first poll is still due 100ms after watching started
		isClosed = true;
		vi.advanceTimersByTime(40);

		expect(callback).toHaveBeenCalledTimes(1);
	});

	it("reports a close once, as soon as the opener gains focus", () => {
		const callback = vi.fn();
		let isClosed = false;
		watchPopupClose(
			popupWindow(() => isClosed),
			callback,
		);

		isClosed = true;
		window.dispatchEvent(new Event("focus"));

		expect(callback).toHaveBeenCalledTimes(1);
		expect(vi.getTimerCount()).toBe(0);

		window.dispatchEvent(new Event("focus"));
		vi.advanceTimersByTime(1000);

		expect(callback).toHaveBeenCalledTimes(1);
	});

	it.each([
		["focus", () => window.dispatchEvent(new Event("focus"))],
		["a poll", () => vi.advanceTimersByTime(100)],
	])("stops watching before it reports a close noticed by %s", (_, notice) => {
		let timersDuringCallback: number | undefined;
		const callback = vi.fn(() => {
			timersDuringCallback = vi.getTimerCount();
			window.dispatchEvent(new Event("focus"));
		});
		watchPopupClose(
			popupWindow(() => true),
			callback,
		);

		notice();

		expect(callback).toHaveBeenCalledTimes(1);
		expect(timersDuringCallback).toBe(0);
	});

	it("stops checking on focus after cleanup", () => {
		const callback = vi.fn();
		const cleanup = watchPopupClose(
			popupWindow(() => true),
			callback,
		);

		cleanup();
		window.dispatchEvent(new Event("focus"));

		expect(callback).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(0);
	});
});

describe("resizePopup", () => {
	it("should resize popup to new dimensions", () => {
		const { win, resizeTo } = resizablePopup();

		expect(resizePopup(win, { width: 600, height: 500 })).toBe(true);

		expect(resizeTo).toHaveBeenCalledWith(600, 500);
	});

	it("adds the window frame, so dimensions mean the content area as they do on open", () => {
		const { win, resizeTo } = resizablePopup();
		vi.spyOn(win, "innerWidth", "get").mockReturnValue(390);
		vi.spyOn(win, "innerHeight", "get").mockReturnValue(240);

		resizePopup(win, { width: 600, height: 500 });
		resizePopup(win, { height: 500 });

		expect(resizeTo.mock.calls).toEqual([
			[610, 560],
			[400, 560],
		]);
	});

	it("never shrinks the request when page zoom makes the content look larger than the window", () => {
		const { win, resizeTo } = resizablePopup();
		vi.spyOn(win, "innerWidth", "get").mockReturnValue(800);
		vi.spyOn(win, "innerHeight", "get").mockReturnValue(600);

		resizePopup(win, { width: 600, height: 500 });

		expect(resizeTo).toHaveBeenCalledExactlyOnceWith(600, 500);
	});

	it("should use current dimensions as fallback", () => {
		const { win, resizeTo } = resizablePopup();

		resizePopup(win, {});

		expect(resizeTo).toHaveBeenCalledWith(400, 300);
	});

	it("keeps current dimensions when resize uses nonpixel CSS units", () => {
		const { win, resizeTo } = resizablePopup();
		resizePopup(win, { width: "100%", height: "50vh" });
		expect(resizeTo).toHaveBeenCalledWith(400, 300);
	});

	it("should handle string dimensions", () => {
		const { win, resizeTo } = resizablePopup();

		resizePopup(win, { width: "800px", height: "600px" });

		expect(resizeTo).toHaveBeenCalledWith(800, 600);
	});

	it("reports a denied resize without throwing", () => {
		const { win } = resizablePopup();
		win.resizeTo = () => {
			throw new Error("Resize blocked");
		};

		expect(resizePopup(win, { width: 600, height: 500 })).toBe(false);
	});

	it("reports cross-origin windows whose outer size cannot be read", () => {
		const { win: crossOrigin, resizeTo } = resizablePopup();
		vi.spyOn(crossOrigin, "outerWidth", "get").mockImplementation(() => {
			throw new DOMException("Blocked", "SecurityError");
		});

		expect(resizePopup(crossOrigin, { height: 500 })).toBe(false);
		expect(resizeTo).not.toHaveBeenCalled();
	});
});

describe("readBlankPopupDocument", () => {
	it("returns the popup's document", () => {
		const win = popupWindow();
		expect(readBlankPopupDocument(win)).toBe(win.document);
	});

	it("returns null when the browser denies access", () => {
		const win: Pick<Window, "document"> = {
			get document(): Document {
				throw new DOMException("denied", "SecurityError");
			},
		};
		expect(readBlankPopupDocument(win as Window)).toBeNull();
	});
});
