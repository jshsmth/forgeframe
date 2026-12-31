/**
 * Unit tests for the `autoResize` observer in `@/core/host/auto-resize`.
 *
 * jsdom has no layout or `ResizeObserver`, so both are supplied here;
 * `browser/self-sizing.spec.ts` covers real layout.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchContentSize } from "@/core/host/auto-resize";

describe("watchContentSize", () => {
	let layOut: () => void;
	let observed: Element | undefined;
	let height: number;
	let stops: (() => void)[] = [];

	/** Starts watching until the end of the test. */
	function watch(report: (height?: number) => Promise<void>) {
		const stop = watchContentSize({ height: true }, (size) =>
			report(size.height),
		);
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
				unobserve() {}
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
		let report: ReturnType<typeof vi.fn<(height?: number) => Promise<void>>>;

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

	describe("one element", () => {
		const add = (height: number) => {
			const element = document.createElement("div");
			element.id = "card";
			element.getBoundingClientRect = () => new DOMRect(0, 0, 200, height);
			document.body.append(element);
			return element;
		};
		const frame = () => vi.advanceTimersByTimeAsync(20);

		beforeEach(() => {
			vi.useFakeTimers();
			vi.spyOn(console, "warn").mockImplementation(() => {});
		});

		afterEach(() => {
			vi.useRealTimers();
			document.body.innerHTML = "";
		});

		it("is followed whenever the selector finds it", async () => {
			const report = vi.fn(async () => {});
			stops.push(watchContentSize({ height: true, element: "#card" }, report));
			await frame();
			expect(report).not.toHaveBeenCalled();

			const first = add(40);
			await frame();
			first.remove();
			await frame();
			add(70);
			await frame();
			expect(report.mock.calls).toEqual([[{ height: 40 }], [{ height: 70 }]]);
			await vi.advanceTimersByTimeAsync(20_000);
			expect(console.warn).not.toHaveBeenCalled();
		});

		it("warns once when it never appears, and still follows it later", async () => {
			const report = vi.fn(async () => {});
			stops.push(watchContentSize({ height: true, element: "#card" }, report));
			await vi.advanceTimersByTimeAsync(9_900);
			expect(console.warn).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(60_000);
			expect(console.warn).toHaveBeenCalledExactlyOnceWith(
				expect.stringContaining('found no element for "#card"'),
			);
			add(40);
			await frame();
			expect(report).toHaveBeenCalledExactlyOnceWith({ height: 40 });
		});

		it("does not warn once it has stopped", async () => {
			watchContentSize({ height: true, element: "#card" }, async () => {})();
			await vi.advanceTimersByTimeAsync(20_000);
			expect(console.warn).not.toHaveBeenCalled();
		});
	});

	describe("the width", () => {
		/** What the content wants, and what the page's scroll bars take. */
		let natural: number;
		let bars: { width: number; height: number };
		const root = document.documentElement;

		beforeEach(() => {
			natural = 280.4;
			bars = { width: 0, height: 0 };
			vi.useFakeTimers();
			vi.spyOn(root, "getBoundingClientRect").mockImplementation(
				() =>
					new DOMRect(
						0,
						0,
						root.style.width === "max-content" ? natural : 400,
						height,
					),
			);
			vi.spyOn(window, "innerWidth", "get").mockReturnValue(400);
			vi.spyOn(window, "innerHeight", "get").mockReturnValue(100);
			vi.spyOn(root, "clientWidth", "get").mockImplementation(
				() => 400 - bars.width,
			);
			vi.spyOn(root, "clientHeight", "get").mockImplementation(
				() => 100 - bars.height,
			);
			vi.spyOn(document, "compatMode", "get").mockReturnValue("CSS1Compat");
		});

		afterEach(() => {
			vi.useRealTimers();
			root.removeAttribute("style");
			document.body.innerHTML = "";
		});

		const follow = (options: Parameters<typeof watchContentSize>[0]) => {
			const report = vi.fn(async () => {});
			stops.push(watchContentSize(options, report));
			layOut();
			return report;
		};

		it("is the natural one, and leaves no style behind", () => {
			const report = follow({ width: true });
			expect(report).toHaveBeenCalledExactlyOnceWith({ width: 281 });
			expect(root.hasAttribute("style")).toBe(false);
		});

		it("keeps the page's own inline style", () => {
			root.style.cssText = "color: red; width: 90%";
			const report = follow({ width: true, height: true });
			expect(report).toHaveBeenCalledExactlyOnceWith({
				width: 281,
				height: 120,
			});
			expect(root.style.cssText).toBe("color: red; width: 90%;");
		});

		it("has room for the edges of a zoomed page", () => {
			vi.stubGlobal("devicePixelRatio", 0.5);
			expect(follow({ width: true })).toHaveBeenCalledWith({ width: 283 });
		});

		it("counts a scroll bar that stays, on either side", async () => {
			bars = { width: 15, height: 12 };
			// Only the width is followed, so nothing will take the bar away.
			expect(follow({ width: true })).toHaveBeenCalledWith({ width: 296 });

			natural = 500;
			const report = follow({ width: true, height: true });
			expect(report).toHaveBeenLastCalledWith({ width: 500, height: 120 });
			await vi.advanceTimersByTimeAsync(300);
			// The page applied it, and the window is still smaller on both sides.
			expect(report).toHaveBeenLastCalledWith({ width: 515, height: 132 });
		});

		it("does not count what a page without a doctype calls the client width", () => {
			bars = { width: 200, height: 0 };
			vi.spyOn(document, "compatMode", "get").mockReturnValue("BackCompat");
			expect(follow({ width: true })).toHaveBeenCalledWith({ width: 281 });
		});

		it("is left alone while the content has none", () => {
			const report = follow({ width: true });
			expect(report).toHaveBeenCalledExactlyOnceWith({ width: 281 });
			natural = 0;
			layOut();
			expect(report).toHaveBeenCalledOnce();
			expect(
				follow({ width: true, height: true }),
			).toHaveBeenCalledExactlyOnceWith({ height: 120 });
		});

		it("is measured less often while changes keep giving the same one", async () => {
			const report = follow({ width: true });
			const measure = vi.mocked(root.getBoundingClientRect);
			const changeFor = async (frames: number) => {
				const before = measure.mock.calls.length;
				for (let frame = 0; frame < frames; frame++) {
					document.body.append("x");
					await vi.advanceTimersByTimeAsync(20);
				}
				return measure.mock.calls.length - before;
			};
			await changeFor(30);
			expect(await changeFor(100)).toBeLessThan(15);

			// It is back to normal once the size changes.
			natural = 300;
			await changeFor(30);
			expect(report).toHaveBeenLastCalledWith({ width: 300 });
			expect(await changeFor(10)).toBeGreaterThan(8);
		});

		it("is not measured by a delay that still waits when it stops", async () => {
			const report = vi.fn(async () => {});
			const stop = watchContentSize({ width: true }, report);
			stops.push(stop);
			// Changes that come faster than frames, so that the next delay already
			// waits when the size changes and measuring is back to normal.
			const changeUntil = async (isDone: () => boolean) => {
				for (let change = 0; change < 1000 && !isDone(); change++) {
					document.body.append("x");
					await vi.advanceTimersByTimeAsync(4);
				}
				expect(isDone()).toBe(true);
			};
			const start = performance.now();
			await changeUntil(() => performance.now() - start > 1000);
			natural = 300;
			await changeUntil(() => report.mock.calls.length === 2);
			document.body.append("x");
			await vi.advanceTimersByTimeAsync(20);

			stop();
			const measure = vi.mocked(root.getBoundingClientRect).mockClear();
			await vi.advanceTimersByTimeAsync(1000);
			expect(measure).not.toHaveBeenCalled();
		});

		it("is not reported when measuring it leads to the stop", () => {
			const report = vi.fn(async () => {});
			const stop = watchContentSize({ width: true }, report);
			stops.push(stop);
			vi.mocked(root.getBoundingClientRect).mockImplementation(() => {
				// As a custom element that observes its `style` attribute can do.
				if (root.style.width === "max-content") stop();
				return new DOMRect(0, 0, natural, height);
			});
			layOut();
			expect(root.hasAttribute("style")).toBe(false);
			expect(report).not.toHaveBeenCalled();
		});

		it("is not measured for an attribute that gets the value it had", async () => {
			follow({ width: true });
			document.body.setAttribute("data-size", "1");
			await vi.advanceTimersByTimeAsync(20);
			const measure = vi.mocked(root.getBoundingClientRect).mockClear();
			document.body.setAttribute("data-size", "1");
			await vi.advanceTimersByTimeAsync(20);
			expect(measure).not.toHaveBeenCalled();
		});

		it("puts back the animations that measuring started again", () => {
			const animation = (name: string, currentTime: number) => ({
				effect: { target: document.body },
				animationName: name,
				playState: "running",
				currentTime,
				cancel: vi.fn(),
			});
			// `visibility 0s .3s`, which the page started and waits for.
			const delayed = {
				effect: { target: document.body },
				transitionProperty: "visibility",
				playState: "running",
				currentTime: 200,
				cancel: vi.fn(),
			};
			const old = [animation("runs", 700), animation("stays", 100), delayed];
			const restarted = [
				animation("runs", 0),
				{ ...animation("stays", 0), playState: "finished" },
				animation("ended", 0),
				delayed,
			];
			let calls = 0;
			Object.assign(document, {
				getAnimations: () => (calls++ % 2 ? restarted : old),
			});
			const heard: string[] = [];
			const end = (type: string, details: object) => {
				const event = Object.assign(
					new Event(type, { bubbles: true }),
					details,
				);
				document.body.dispatchEvent(event);
			};
			for (const type of ["animationend", "transitionend"])
				document.body.addEventListener(type, () => heard.push(type));
			try {
				follow({ width: true });
				expect(restarted.map(({ currentTime }) => currentTime)).toEqual([
					700, 100, 0, 200,
				]);
				expect(restarted[2]?.cancel).toHaveBeenCalledOnce();
				expect(restarted[0]?.cancel).not.toHaveBeenCalled();

				// The browser announces an end that the page heard before.
				end("animationend", { animationName: "stays" });
				end("transitionend", { propertyName: "opacity", elapsedTime: 0 });
				expect(heard).toEqual([]);
				end("transitionend", { propertyName: "visibility", elapsedTime: 0 });
				expect(heard.splice(0)).toEqual(["transitionend"]);
				end("animationend", { animationName: "runs" });
				end("transitionend", { propertyName: "opacity", elapsedTime: 0.2 });
				vi.advanceTimersByTime(200);
				end("animationend", { animationName: "stays" });
				expect(heard).toEqual([
					"animationend",
					"transitionend",
					"animationend",
				]);
			} finally {
				Reflect.deleteProperty(document, "getAnimations");
			}
		});

		it("measures again when fonts arrive, until it stops", async () => {
			let arrive = () => {};
			const load = () => {
				fonts.ready = new Promise<void>((resolve) => {
					arrive = resolve;
				});
			};
			const fonts = Object.assign(new EventTarget(), {
				ready: Promise.resolve(),
			});
			load();
			Object.defineProperty(document, "fonts", {
				configurable: true,
				value: fonts,
			});
			try {
				const arriveWith = async (width: number) => {
					natural = width;
					await vi.advanceTimersByTimeAsync(20);
					expect(report).not.toHaveBeenLastCalledWith({ width });
					arrive();
					await vi.advanceTimersByTimeAsync(20);
				};
				// Already loading at the start, without an event.
				const report = follow({ width: true });
				await arriveWith(300);
				expect(report).toHaveBeenLastCalledWith({ width: 300 });

				load();
				fonts.dispatchEvent(new Event("loading"));
				await arriveWith(310);
				expect(report).toHaveBeenLastCalledWith({ width: 310 });

				load();
				fonts.dispatchEvent(new Event("loading"));
				stops.at(-1)?.();
				await arriveWith(320);
				expect(report).toHaveBeenLastCalledWith({ width: 310 });
			} finally {
				Reflect.deleteProperty(document, "fonts");
			}
		});

		it("measures again when an image arrives", async () => {
			const report = follow({ width: true });
			natural = 300;
			document.body.dispatchEvent(new Event("load"));
			await vi.advanceTimersByTimeAsync(20);
			expect(report).toHaveBeenLastCalledWith({ width: 300 });
		});

		it("takes an element's width as it is when nothing around it matters", () => {
			const element = document.createElement("div");
			element.id = "card";
			document.body.append(element);
			element.getBoundingClientRect = () =>
				new DOMRect(0, 0, element.style.width === "max-content" ? 20 : 250, 40);
			const options = { width: true, element: "#card" };
			expect(follow(options)).toHaveBeenCalledWith({ width: 250 });

			// This one fills the page, until it may be as wide as its content.
			element.getBoundingClientRect = () =>
				new DOMRect(
					0,
					0,
					element.style.width === "max-content"
						? 20
						: Number.parseInt(root.style.width || "400", 10),
					40,
				);
			expect(follow(options)).toHaveBeenCalledWith({ width: 20 });
		});

		it("does not count shares of the width that is being looked for", () => {
			const element = document.createElement("span");
			element.id = "card";
			element.style.cssText = "max-width: 50%; min-width: 80%";
			document.body.append(element);
			const measured: string[] = [];
			element.getBoundingClientRect = () => {
				measured.push(element.style.cssText);
				return new DOMRect(0, 0, measured.length, 40);
			};
			follow({ width: true, element: "#card" });
			for (const style of [
				"width: max-content",
				"display: inline-block",
				"max-width: none",
				"min-width: 0px",
			])
				expect(measured.at(-1)).toContain(`${style} !important;`);
			expect(element.style.cssText).toBe("max-width: 50%; min-width: 80%;");
		});

		it("puts back scroll positions, and hides only the scrolls it caused", () => {
			const scroller = document.createElement("div");
			const host = document.createElement("div");
			host.attachShadow({ mode: "open" }).append(document.createElement("p"));
			document.body.append(scroller, host);
			scroller.scrollTo = (options) => {
				scroller.scrollLeft = (options as ScrollToOptions).left ?? 0;
			};
			vi.spyOn(root, "getBoundingClientRect").mockImplementation(() => {
				if (root.style.width) scroller.scrollLeft = 0;
				return new DOMRect(0, 0, natural, height);
			});
			const scrolled = vi.fn();
			scroller.addEventListener("scroll", scrolled);
			follow({ width: true });
			const measureAgain = () => {
				layOut();
				scroller.dispatchEvent(new Event("scroll"));
			};

			scroller.scrollLeft = 50;
			scroller.dispatchEvent(new Event("scroll"));
			expect(scrolled).toHaveBeenCalledTimes(1);
			measureAgain();
			expect(scroller.scrollLeft).toBe(50);
			expect(scrolled).toHaveBeenCalledTimes(1);

			// The user scrolled on before the measurement, so the page must hear it.
			scroller.scrollLeft = 80;
			measureAgain();
			expect(scroller.scrollLeft).toBe(80);
			expect(scrolled).toHaveBeenCalledTimes(2);
			document.dispatchEvent(new Event("scroll"));
			window.dispatchEvent(new Event("scroll"));
		});
	});
});
