/** What a window reads from the other window's handshake, however malformed. */
import { describe, expect, it } from "vitest";
import { LOCAL_RELEASE, RemoteRelease } from "@/communication/release";
import { VERSION } from "@/index";
import { forgeFrameError } from "../forgeframe-error";

describe("RemoteRelease", () => {
	it("supports only the features the other window listed", () => {
		const release = new RemoteRelease({
			version: "3.4.0",
			features: ["streams", "unknown-to-us"],
		});
		expect(release.version).toBe("3.4.0");
		expect(release.supports("streams")).toBe(true);
		expect(release.supports("relays")).toBe(false);
		expect(() => release.require("streams")).not.toThrow();
	});

	it("names both versions when a feature is missing", () => {
		const release = new RemoteRelease({ version: "3.0.0", features: [] });
		for (const part of ['"streams"', "3.0.0", VERSION])
			expect(() => release.require("streams")).toThrow(
				forgeFrameError("VERSION_MISMATCH", part),
			);
	});

	it.each([
		["nothing", undefined],
		["null", null],
		["no fields", {}],
		["malformed fields", { version: 3, features: "streams" }],
		["malformed entries", { version: "", features: [null, 1, {}] }],
	])("ignores %s instead of failing", (_label, data) => {
		const release = new RemoteRelease(data);
		expect(release.version).toBeUndefined();
		expect(release.supports("streams")).toBe(false);
		expect(() => release.require("streams")).toThrow(
			forgeFrameError("VERSION_MISMATCH", "(unknown version)"),
		);
	});

	it("reads its own release", () => {
		expect(new RemoteRelease(LOCAL_RELEASE).version).toBe(VERSION);
	});
});
