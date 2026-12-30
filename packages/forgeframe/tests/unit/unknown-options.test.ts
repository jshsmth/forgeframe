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
