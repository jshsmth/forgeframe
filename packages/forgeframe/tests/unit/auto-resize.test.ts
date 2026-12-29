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
	let stops: (() => void)[] = [];

	/** Starts watching until the end of the test. */
	function watch(report: Parameters<typeof watchContentHeight>[0]) {
		const stop = watchContentHeight(report);
		stops.push(stop);
		return stop;
	}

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
		for (const stop of stops) stop();
		stops = [];
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("reports the root element's height, rounded up so nothing is clipped", () => {
		const report = vi.fn(async () => {});
		watch(report);
		height = 120.2;
		layOut();
		expect(observed).toBe(document.documentElement);
		expect(report).toHaveBeenCalledExactlyOnceWith(121);
	});

	it("reports a height once until it changes", () => {
		const report = vi.fn(async () => {});
		watch(report);
		layOut();
		layOut();
		height = 90;
		layOut();
		expect(report.mock.calls).toEqual([[120], [90]]);
	});

	it("ignores a window without layout and a page without content", () => {
		const report = vi.fn(async () => {});
		const width = vi.spyOn(window, "innerWidth", "get").mockReturnValue(0);
		watch(report);
		layOut();
		width.mockReturnValue(300);
		height = 0;
		layOut();
		expect(report).not.toHaveBeenCalled();
	});

	it("reports the same height again after a report failed", async () => {
		const report = vi.fn(async () => {});
		report.mockRejectedValueOnce(new Error("lost"));
		watch(report);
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
			watch(report);
			growWithWindow();
			const reports = report.mock.calls.length;
			expect(reports).toBeLessThan(6);
			for (const delay of [250, 125, 84]) {
				expect(console.warn).not.toHaveBeenCalled();
				vi.advanceTimersByTime(delay);
				windowHeight = height;
				height += 16;
				vi.advanceTimersByTime(16);
				// The browser also observes the growth that the test found.
				layOut();
			}
			expect(console.warn).toHaveBeenCalledOnce();
			vi.advanceTimersByTime(3000);
			layOut();
			expect(report).toHaveBeenCalledTimes(reports + 3);
		});

		it("keeps following content that grew by chance as the window did", () => {
			watch(report);
			growWithWindow();
			vi.advanceTimersByTime(250);
			// One frame shows both the new window and unrelated new content.
			windowHeight = height;
			height += 200;
			vi.advanceTimersByTime(16);
			layOut();
			vi.advanceTimersByTime(125);
			expect(report).toHaveBeenLastCalledWith(height);

			windowHeight = height;
			vi.advanceTimersByTime(16);
			height = 700;
			layOut();
			expect(report).toHaveBeenLastCalledWith(700);
			expect(console.warn).not.toHaveBeenCalled();
		});

		it("does not take content that keeps growing on its own for a loop", () => {
			watch(report);
			growWithWindow();
			vi.advanceTimersByTime(250);
			windowHeight = height;
			for (let step = 0; step < 100; step++) {
				height += 5;
				vi.advanceTimersByTime(16);
				layOut();
			}
			expect(console.warn).not.toHaveBeenCalled();
			vi.advanceTimersByTime(300);
			expect(report).toHaveBeenLastCalledWith(height);
		});

		it("keeps following content that has settled", () => {
			watch(report);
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
				watch(report);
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
			watch(report);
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
			watch(report);
			growWithWindow();
			vi.advanceTimersByTime(300);
			height = 400;
			vi.advanceTimersByTime(3000);
			expect(report).toHaveBeenLastCalledWith(400);
			expect(console.warn).not.toHaveBeenCalled();
		});
	});

	it("requests one frame for each batch of content changes, until it stops", async () => {
		const frames: (() => void)[] = [];
		vi.stubGlobal("requestAnimationFrame", (frame: () => void) =>
			frames.push(frame),
		);
		const stop = watch(vi.fn(async () => {}));
		const element = document.createElement("p");
		const change = async (apply: () => void) => {
			apply();
			await Promise.resolve();
			return frames.length;
		};

		expect(await change(() => document.body.append(element))).toBe(1);
		expect(await change(() => element.append("text"))).toBe(1);
		frames[0]?.();
		expect(await change(() => (element.style.height = "90px"))).toBe(2);
		frames[1]?.();

		stop();
		expect(await change(() => element.remove())).toBe(2);
	});

	it("stops when told to", () => {
		const report = vi.fn(async () => {});
		watch(report)();
		layOut();
		expect(report).not.toHaveBeenCalled();
	});
});
