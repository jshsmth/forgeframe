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

	describe("content that grows again as soon as the window does", () => {
		let windowHeight: number;
		let report: ReturnType<typeof vi.fn<(height: number) => Promise<void>>>;

		beforeEach(() => {
			vi.useFakeTimers();
			windowHeight = 50;
			vi.spyOn(window, "innerHeight", "get").mockImplementation(
				() => windowHeight,
			);
			vi.spyOn(console, "warn").mockImplementation(() => {});
			report = vi.fn(async () => {});
		});

		afterEach(() => {
			vi.useRealTimers();
		});

		/** Applies each report to the window and grows the content with it. */
		const growWithWindow = () => {
			for (let step = 0; step < 5; step++) {
				layOut();
				windowHeight = height;
				height += 16;
			}
			layOut();
		};

		it("stops with a warning when the content still follows the window", () => {
			watchContentHeight(report);
			growWithWindow();
			const reports = report.mock.calls.length;
			expect(reports).toBeLessThan(6);
			vi.advanceTimersByTime(300);
			expect(report).toHaveBeenCalledTimes(reports + 1);

			windowHeight = height;
			height += 16;
			vi.advanceTimersByTime(50);
			layOut();
			expect(console.warn).toHaveBeenCalledOnce();
			expect(report).toHaveBeenCalledTimes(reports + 1);
		});

		it("keeps following content that has settled", () => {
			watchContentHeight(report);
			growWithWindow();
			vi.advanceTimersByTime(300);
			expect(report).toHaveBeenLastCalledWith(height);

			windowHeight = height;
			vi.advanceTimersByTime(50);
			height = 400;
			layOut();
			expect(report).toHaveBeenLastCalledWith(400);
			expect(console.warn).not.toHaveBeenCalled();
		});

		it.each(["hidden", "empty"])(
			"does not report a page that is %s when its height is due",
			(state) => {
				const width = vi.spyOn(window, "innerWidth", "get");
				watchContentHeight(report);
				growWithWindow();
				const settled = height;
				report.mockClear();
				if (state === "hidden") width.mockReturnValue(0);
				height = 0;
				vi.advanceTimersByTime(1000);
				expect(report).not.toHaveBeenCalled();

				width.mockRestore();
				height = settled;
				layOut();
				expect(report).toHaveBeenCalledExactlyOnceWith(settled);
			},
		);

		it("reports a height it paused at once a hidden page is drawn again", () => {
			const width = vi.spyOn(window, "innerWidth", "get");
			watchContentHeight(report);
			growWithWindow();
			report.mockClear();
			width.mockReturnValue(0);
			vi.advanceTimersByTime(250);
			expect(report).not.toHaveBeenCalled();

			width.mockRestore();
			vi.advanceTimersByTime(50);
			expect(report).toHaveBeenCalledExactlyOnceWith(height);
		});

		it("keeps following when the consumer never resizes the iframe", () => {
			watchContentHeight(report);
			growWithWindow();
			vi.advanceTimersByTime(300);
			height = 400;
			vi.advanceTimersByTime(3000);
			expect(report).toHaveBeenLastCalledWith(400);
			expect(console.warn).not.toHaveBeenCalled();
		});
	});

	it("stops when told to", () => {
		const report = vi.fn(async () => {});
		watchContentHeight(report)();
		layOut();
		expect(report).not.toHaveBeenCalled();
	});
});
