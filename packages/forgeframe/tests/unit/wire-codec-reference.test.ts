import { expect, it, vi } from "vitest";
import { compareInPage } from "../../bench/wire-page.mjs";
import { current, reference } from "../wire-codec-versions";

it("encodes and decodes what the plain walk does, with the same errors and user code", async () => {
	const { stats, domCount, failures } = await compareInPage(
		reference,
		current,
		window,
		{ every: 61, seeds: 500 },
	);
	expect(failures).toEqual([]);
	// Fewer cases would mean that the comparison lost some of its values.
	expect(domCount).toBeGreaterThan(900);
	expect(stats.accepted).toBeGreaterThan(1000);
	expect(stats.rejected).toBeGreaterThan(1000);
}, 30_000);

it("rejects a value too deep for JSON while its functions can still be rolled back", () => {
	const nested = (depth: number) => {
		let value: unknown = 1;
		for (let level = 0; level < depth; level++) value = [value];
		return value;
	};
	const encode = (depth: number) =>
		current.encodeForWire(nested(depth), () => {
			throw new Error("No functions here");
		});
	// How deep each walk reaches depends on the engine and on compiled code, so
	// stand in for a JSON that gives up first. Vitest uses this method too.
	const native = JSON.stringify;
	let deepCalls = 0;
	const stringify = vi
		.spyOn(JSON, "stringify")
		.mockImplementation((...args: Parameters<typeof native>) => {
			let depth = 0;
			for (let value = args[0]; Array.isArray(value); value = value[0]) depth++;
			if (depth < 90) return native(...args);
			deepCalls++;
			throw new RangeError("too deep for JSON");
		});
	try {
		expect(() => encode(1100)).toThrow("too deep for JSON");
		expect(deepCalls).toBe(1);
		const encoded = encode(100);
		expect(deepCalls).toBe(1);
		stringify.mockRestore();
		expect(encoded).toEqual(nested(100));
	} finally {
		stringify.mockRestore();
	}
});
