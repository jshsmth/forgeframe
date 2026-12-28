/**
 * Unit tests for the `autoResize` observer in `@/core/host/auto-resize`.
 *
 * jsdom has no layout or `ResizeObserver`, so both are supplied here;
 * `browser/self-sizing.spec.ts` covers real layout.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchContentHeight } from "@/core/host/auto-resize";

describe("watchContentHeight", () => {
	let layOut: () => void;
	let observed: Element | undefined;
	let height: number;

	beforeEach(() => {
		observed = undefined;
		height = 120;
		vi.stubGlobal(
			"ResizeObserver",
			class {
				constructor(callback: () => void) {
					layOut = () => observed && callback();
				}
				observe(element: Element) {
					observed = element;
				}
				disconnect() {
					observed = undefined;
				}
			},
		);
		vi.spyOn(
			document.documentElement,
			"getBoundingClientRect",
		).mockImplementation(() => new DOMRect(0, 0, 300, height));
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("reports the root element's height, rounded up so nothing is clipped", () => {
		const report = vi.fn(async () => {});
		watchContentHeight(report);
		height = 120.2;
		layOut();
		expect(observed).toBe(document.documentElement);
		expect(report).toHaveBeenCalledExactlyOnceWith(121);
	});

	it("reports a height once until it changes", () => {
		const report = vi.fn(async () => {});
		watchContentHeight(report);
		layOut();
		layOut();
		height = 90;
		layOut();
		expect(report.mock.calls).toEqual([[120], [90]]);
	});

	it("ignores a window without layout and a page without content", () => {
		const report = vi.fn(async () => {});
		const width = vi.spyOn(window, "innerWidth", "get").mockReturnValue(0);
		watchContentHeight(report);
		layOut();
		width.mockReturnValue(300);
		height = 0;
		layOut();
		expect(report).not.toHaveBeenCalled();
	});

	it("reports the same height again after a report failed", async () => {
		const report = vi.fn(async () => {});
		report.mockRejectedValueOnce(new Error("lost"));
		watchContentHeight(report);
		layOut();
		await Promise.resolve();
		await Promise.resolve();
		layOut();
		expect(report.mock.calls).toEqual([[120], [120]]);
	});

	it("stops when told to", () => {
		const report = vi.fn(async () => {});
		watchContentHeight(report)();
		layOut();
		expect(report).not.toHaveBeenCalled();
	});
});
