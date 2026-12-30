/**
 * Unit tests for option names `create()` and `render()` do not know.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearComponents } from "@/core/component";
import type { ComponentOptions, RenderOptions } from "@/index";
import { create } from "@/index";
import { forgeFrameError } from "../forgeframe-error";

const createWith = (options: Record<string, unknown>) =>
	create({
		tag: "unknown-options",
		url: "https://host.example.com/widget",
		...options,
	} as unknown as ComponentOptions);

beforeEach(clearComponents);

describe("unknown create() options", () => {
	it.each([
		["hostOrigin", "hostOrigins"],
		["sandBox", "sandbox"],
		["initTimout", "initTimeout"],
		["prop", "props"],
		["contanerTemplate", "containerTemplate"],
		["popPrerenderTemplate", "popupPrerenderTemplate"],
	])("names %s and suggests %s", (name, suggestion) => {
		expect(() => createWith({ [name]: "value" })).toThrow(
			forgeFrameError(
				"VALIDATION",
				`create() has no option "${name}". Did you mean "${suggestion}"?`,
			),
		);
	});

	it.each([
		["noopener", true],
		["noreferrer", true],
		["noopener", false],
	])("says why popupFeatures cannot have %s: %s", (name, value) => {
		expect(() => createWith({ popupFeatures: { [name]: value } })).toThrow(
			forgeFrameError(
				"VALIDATION",
				`create() popupFeatures cannot have "${name}": the popup could not reach this page, and this page could not reach the popup`,
			),
		);
	});

	it.each([
		["width", 400],
		["scrollbars", "yes"],
		["popup", true],
	])(
		"refuses the popup feature %s and says where the size comes from",
		(name, value) => {
			expect(() => createWith({ popupFeatures: { [name]: value } })).toThrow(
				forgeFrameError(
					"VALIDATION",
					`create() popupFeatures has no option "${name}". It takes left and top; set the size with dimensions.`,
				),
			);
		},
	);

	it.each([
		[
			"left=10",
			"create() popupFeatures must be an object, such as { left: 100, top: 50 }, or a function that returns one",
		],
		[[10, 20], "must be an object"],
		[null, "must be an object"],
		[
			{ left: "10" },
			"create() popupFeatures: left must be a finite number of pixels",
		],
		[{ top: Number.NaN }, "top must be a finite number"],
		[{ left: Number.POSITIVE_INFINITY }, "left must be a finite number"],
	])("refuses popupFeatures %o", (popupFeatures, message) => {
		expect(() => createWith({ popupFeatures })).toThrow(
			forgeFrameError("VALIDATION", message),
		);
	});

	it.each([
		undefined,
		{},
		{ left: 10, top: undefined },
		{ noopener: undefined },
	])("accepts popupFeatures %o", (popupFeatures) => {
		expect(() => createWith({ popupFeatures })).not.toThrow();
	});

	it.each(["colour", "src", "toString"])(
		"names %s without a suggestion when no name is close",
		(name) => {
			let message = "";
			try {
				createWith({ [name]: "value" });
			} catch (error) {
				message = (error as Error).message;
			}
			expect(message).toBe(`create() has no option "${name}".`);
		},
	);

	it("does not register the tag, and accepts an unknown name set to undefined", () => {
		expect(() => createWith({ hostOrigin: "https://a.example" })).toThrow(
			forgeFrameError("VALIDATION"),
		);
		expect(() => createWith({ hostOrigin: undefined })).not.toThrow();
	});

	it("reports a removed option with its own message", () => {
		expect(() => createWith({ timeout: 1 })).toThrow(
			forgeFrameError("VALIDATION", "Use initTimeout"),
		);
		expect(() => createWith({ autoResize: true })).toThrow(
			forgeFrameError("VALIDATION", "autoResize: true to initHost()"),
		);
	});
});

describe("unknown render() options", () => {
	it("rejects without opening a popup or using up the instance", async () => {
		const open = vi.spyOn(window, "open").mockReturnValue(null);
		const instance = createWith({})();
		const render = (options: object) =>
			instance.render("body", "popup", options as RenderOptions);
		await expect(render({ windows: null })).rejects.toThrow(
			forgeFrameError(
				"VALIDATION",
				'render() has no option "windows". Did you mean "window"?',
			),
		);
		expect(open).not.toHaveBeenCalled();
		// The instance can still render: only the blocked popup stops it.
		await expect(render({ windows: undefined })).rejects.toThrow(
			forgeFrameError("POPUP_BLOCKED"),
		);
	});
});
