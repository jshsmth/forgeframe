import { describe, expect, it } from "vitest";
import { ForgeFrameError, hasErrorCode } from "@/errors";
import { normalizeError } from "@/utils/error";

/** A thrown value whose type cannot be read. */
const uninspectable = new Proxy(
	{},
	{
		getPrototypeOf() {
			throw new Error("inspection failed");
		},
	},
);

describe("Unknown error normalization", () => {
	it("preserves Error identity and existing string conversion", () => {
		const error = new Error("original");
		expect(normalizeError(error)).toBe(error);
		expect(normalizeError(null).message).toBe("null");
	});

	it("provides a stable fallback when coercion or prototype inspection throws", () => {
		const uncoercible = {
			[Symbol.toPrimitive]() {
				throw new Error("coercion failed");
			},
		};
		for (const value of [Object.create(null), uncoercible, uninspectable]) {
			const error = normalizeError(value);
			expect(error.message).toBe("Unknown error");
			expect(error.cause).toBe(value);
		}
	});

	it("keeps a thrown value that is not an Error as the cause", () => {
		const error = normalizeError("plain failure");
		expect(error).toBeInstanceOf(Error);
		expect(error.message).toBe("plain failure");
		expect(error.cause).toBe("plain failure");
	});
});

describe("hasErrorCode", () => {
	it("compares codes, and has none for a value whose type cannot be read", () => {
		const error = new ForgeFrameError("CLOSED", "closed");
		expect(hasErrorCode(error, "CLOSED")).toBe(true);
		expect(hasErrorCode(error, "VALIDATION")).toBe(false);
		expect(hasErrorCode(uninspectable, "CLOSED")).toBe(false);
	});
});
