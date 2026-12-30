import { describe, expect, it, vi } from "vitest";
import {
	promiseFromFunction,
	promiseToFunction,
} from "@/communication/promise-values";
import { ForgeFrameError } from "@/errors";
import { isPromise } from "@/utils/realm-values";

describe("promiseFromFunction", () => {
	it("asks once, and again only after a window that did not answer", async () => {
		const ask = vi
			.fn<() => Promise<string>>()
			.mockRejectedValueOnce(new ForgeFrameError("CLOSED", "gone"))
			.mockResolvedValue("answer");
		const first = promiseFromFunction(ask);
		expect(promiseFromFunction(ask)).toBe(first);
		await expect(first).rejects.toThrow("gone");
		await expect(promiseFromFunction(ask)).resolves.toBe("answer");
		await promiseFromFunction(ask);
		expect(ask).toHaveBeenCalledTimes(2);
	});

	it("keeps any other rejection", async () => {
		const ask = vi.fn().mockRejectedValue(new Error("declined"));
		await expect(promiseFromFunction(ask)).rejects.toThrow("declined");
		await expect(promiseFromFunction(ask)).rejects.toThrow("declined");
		expect(ask).toHaveBeenCalledOnce();
	});
});

it("gives a promise the same function each time", () => {
	const promise = Promise.resolve();
	expect(promiseToFunction(promise)).toBe(promiseToFunction(promise));
	expect(promiseToFunction(promise)()).toBe(promise);
});

describe("isPromise", () => {
	it("accepts a library's own promise class, as zone.js has", async () => {
		const method = "then";
		class OwnPromise {
			readonly [Symbol.toStringTag] = "Promise";
			[method](_resolve: unknown, reject: (reason: unknown) => void) {
				reject("no");
			}
		}
		expect(isPromise(new OwnPromise())).toBe(true);
	});

	it.each([
		["an object with a then method", { ["then" as string]: () => 1 }],
		["data with the tag only", { [Symbol.toStringTag]: "Promise" }],
		["a function", async () => 1],
		["nothing", null],
	])("refuses %s", (_name, value) => {
		expect(isPromise(value)).toBe(false);
	});
});
