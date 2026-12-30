/**
 * Integration tests for sizes nobody can apply. Each one rejects where it was
 * written, because a resize that did nothing used to report success.
 */
import { describe, expect, it, vi } from "vitest";
import { create, type Dimensions } from "@/index";
import { forgeFrameError } from "../forgeframe-error";
import { createIframeIntegrationHarness } from "./helpers";

const url = "https://host.example.com/widget";

const INVALID: [value: unknown, message: string][] = [
	[{ height: Number.NaN }, "height must be a CSS string or a finite number"],
	[{ width: Infinity }, "width must be a CSS string or a finite number"],
	[{ width: null }, "width must be a CSS string or a finite number"],
	[{ height: new Map() }, "height must be a CSS string or a finite number"],
	[{ hieght: 50 }, 'has no option "hieght". Did you mean "height"?'],
	[{ height: 1, maxHeight: 2 }, 'has no option "maxHeight"'],
	[undefined, "must be an object with width and height"],
	[[1, 2], "must be an object with width and height"],
];

describe("dimensions", () => {
	it.each(INVALID)(
		"rejects %o on both sides without resizing",
		async (value, message) => {
			const harness = createIframeIntegrationHarness();
			const Widget = create({ tag: "dimensions-resize", url });
			const instance = Widget();
			const { host } = await harness.renderHost(instance, Widget);
			await host.resize({ height: 200 });
			const resized = vi.fn();
			instance.event.on("resize", resized);
			const dimensions = value as Dimensions;

			await expect(host.resize(dimensions)).rejects.toThrow(
				forgeFrameError("VALIDATION", `host.resize() ${message}`),
			);
			expect(() => instance.resize(dimensions)).toThrow(
				forgeFrameError("VALIDATION", `instance.resize() ${message}`),
			);
			expect(resized).not.toHaveBeenCalled();
			expect(document.querySelector("iframe")?.style.height).toBe("200px");
		},
	);

	it("rejects render() when the dimensions function returns one", async () => {
		createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const instance = create({
			tag: "dimensions-function",
			url,
			dimensions: () => ({ width: Number.NaN }),
		})();
		await expect(instance.render(container)).rejects.toThrow(
			forgeFrameError("VALIDATION", "create() dimensions width must be"),
		);
		expect(container.childElementCount).toBe(0);
	});

	it("accepts a measured rectangle, and ignores a side set to undefined", async () => {
		const harness = createIframeIntegrationHarness();
		const Widget = create({ tag: "dimensions-rectangle", url });
		const { host } = await harness.renderHost(Widget(), Widget);
		// Its sides are getters of a prototype, as in a browser.
		class Rectangle {
			get width() {
				return 320;
			}
			get height() {
				return 180;
			}
			toJSON() {
				return { x: 0, width: this.width, height: this.height };
			}
		}
		await host.resize(new Rectangle());
		const style = document.querySelector("iframe")?.style;
		expect([style?.width, style?.height]).toEqual(["320px", "180px"]);
		await host.resize({ width: 100, height: undefined } as object);
		expect(style?.width).toBe("100px");
	});
});
