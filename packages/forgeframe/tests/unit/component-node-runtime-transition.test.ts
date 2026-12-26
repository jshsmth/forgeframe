/**
 * @vitest-environment node
 */

import { describe, expect, it } from "vitest";
import { create } from "@/core/component";
import { forgeFrameError } from "../forgeframe-error";

describe("Component definitions across runtime transitions", () => {
	it("should defer domain validation for relative URLs until a browser can resolve them", () => {
		expect(() =>
			create({
				tag: "relative-node-component",
				url: "/host.html",
				hostOrigins: "https://allowed.example.com",
			}),
		).not.toThrow();

		expect(() =>
			create({
				tag: "absolute-node-component",
				url: "https://blocked.example.com/host.html",
				hostOrigins: "https://allowed.example.com",
			}),
		).toThrow(
			forgeFrameError(
				"ORIGIN_REJECTED",
				`Component URL origin "https://blocked.example.com" is not allowed by the component's hostOrigins.`,
			),
		);
	});
});
