/**
 * Unit tests for the `prop` schema builder API.
 *
 * Covers Standard Schema compatibility, primitive/composite validators, schema chaining immutability, and normalizeProps integration.
 */
import { describe, expect, it, vi } from "vitest";
import { normalizeProps } from "@/props/normalize";
import { prop } from "@/props/prop";
import type { InferPropsInput, PropsDefinition } from "@/types";
import { forgeFrameError } from "../forgeframe-error";

describe("StandardSchemaV1 compliance", () => {
	it('should have vendor set to "forgeframe"', () => {
		expect(prop.string()["~standard"].vendor).toBe("forgeframe");
	});
});

describe("prop.string()", () => {
	it("should validate strings", () => {
		const schema = prop.string();
		const result = schema["~standard"].validate("hello");
		expect(result).toEqual({ value: "hello" });
	});

	it("should reject non-strings", () => {
		const schema = prop.string();
		expect(schema["~standard"].validate(123)).toEqual({
			issues: [{ message: "Expected string, got number" }],
		});
	});

	it("should reject undefined when not optional", () => {
		const schema = prop.string();
		expect(schema["~standard"].validate(undefined)).toEqual({
			issues: [{ message: "Required" }],
		});
	});

	it("should accept undefined when optional", () => {
		const schema = prop.string().optional();
		const result = schema["~standard"].validate(undefined);
		expect(result).toEqual({ value: undefined });
	});

	it("should use default value when undefined", () => {
		const schema = prop.string().default("fallback");
		const result = schema["~standard"].validate(undefined);
		expect(result).toEqual({ value: "fallback" });
	});

	it("should use default function when undefined", () => {
		let counter = 0;
		const schema = prop.string().default(() => `value-${++counter}`);
		expect(schema["~standard"].validate(undefined)).toEqual({
			value: "value-1",
		});
		expect(schema["~standard"].validate(undefined)).toEqual({
			value: "value-2",
		});
	});

	it("should validate exact length", () => {
		const schema = prop.string().length(3);
		expect(schema["~standard"].validate("ab")).toHaveProperty("issues");
		expect(schema["~standard"].validate("abcd")).toHaveProperty("issues");
		expect(schema["~standard"].validate("abc")).toEqual({ value: "abc" });
	});

	it("should validate pattern", () => {
		const schema = prop.string().pattern(/^[a-z]+$/);
		expect(schema["~standard"].validate("ABC")).toHaveProperty("issues");
		expect(schema["~standard"].validate("abc")).toEqual({ value: "abc" });
	});

	it("should validate email", () => {
		const schema = prop.string().email();
		expect(schema["~standard"].validate("invalid")).toHaveProperty("issues");
		expect(schema["~standard"].validate("user@example.com")).toEqual({
			value: "user@example.com",
		});
	});

	it("should validate url", () => {
		const schema = prop.string().url();
		expect(schema["~standard"].validate("invalid")).toHaveProperty("issues");
		expect(schema["~standard"].validate("https://example.com")).toEqual({
			value: "https://example.com",
		});
	});

	it.each([
		"https:// invalid url",
		"https://",
		"http://[broken",
		"https://example.com:invalid",
		"ftp://example.com",
		"/relative/path",
	])("rejects malformed or non-HTTP URLs: %s", (value) => {
		expect(prop.string().url()["~standard"].validate(value)).toEqual({
			issues: [{ message: "Invalid URL" }],
		});
	});

	it.each([
		"https://example.com:8443/path?q=value#fragment",
		"http://localhost:3000",
		"https://[::1]/path",
		"HTTPS://EXAMPLE.COM/Original%20Path",
	])("preserves a valid HTTP(S) URL: %s", (value) => {
		expect(prop.string().url()["~standard"].validate(value)).toEqual({ value });
	});

	it("keeps URL validation immutable and composable with trimming and patterns", () => {
		const original = prop.string();
		const url = original.url();
		const constrained = url
			.trim()
			.pattern(/example\.com/, "Expected example.com");
		expect(original["~standard"].validate("invalid")).toEqual({
			value: "invalid",
		});
		expect(
			constrained["~standard"].validate(" https://example.com/path "),
		).toEqual({
			value: "https://example.com/path",
		});
		expect(constrained["~standard"].validate("https://other.com")).toEqual({
			issues: [{ message: "Expected example.com" }],
		});
		expect(constrained["~standard"].validate("example.com")).toEqual({
			issues: [{ message: "Invalid URL" }],
		});
	});

	it("should validate uuid", () => {
		const schema = prop.string().uuid();
		expect(schema["~standard"].validate("invalid")).toHaveProperty("issues");
		expect(
			schema["~standard"].validate("550e8400-e29b-41d4-a716-446655440000"),
		).toEqual({ value: "550e8400-e29b-41d4-a716-446655440000" });
	});

	it("should validate nonempty", () => {
		const schema = prop.string().nonempty();
		expect(schema["~standard"].validate("")).toHaveProperty("issues");
		expect(schema["~standard"].validate("a")).toEqual({ value: "a" });
	});
	it("trims before applying length constraints without changing the original string schema", () => {
		const original = prop.string();
		const trimmed = original.trim();
		const constrained = trimmed.nonempty().max(3);
		expect(constrained["~standard"].validate("  abc\n")).toEqual({
			value: "abc",
		});
		expect(constrained["~standard"].validate(" \t\n ")).toHaveProperty(
			"issues",
		);
		expect(constrained["~standard"].validate("  abcd  ")).toHaveProperty(
			"issues",
		);
		expect(trimmed["~standard"].validate(" \t\n ")).toEqual({ value: "" });
		expect(original["~standard"].validate("  abc\n")).toEqual({
			value: "  abc\n",
		});
	});

	it("should validate global regex patterns consistently", () => {
		const schema = prop.string().pattern(/^[a-z]+$/g);

		expect(schema["~standard"].validate("abc")).toEqual({ value: "abc" });
		expect(schema["~standard"].validate("abc")).toEqual({ value: "abc" });
	});

	it("requires every chained pattern, email, and UUID refinement", () => {
		const corporateEmail = prop
			.string()
			.email()
			.pattern(/@corp\.com$/);
		expect(corporateEmail["~standard"].validate("@corp.com")).toEqual({
			issues: [{ message: "Invalid email address" }],
		});
		expect(corporateEmail["~standard"].validate("user@other.com")).toEqual({
			issues: [{ message: "String must match pattern /@corp\\.com$/" }],
		});
		expect(corporateEmail["~standard"].validate("user@corp.com")).toEqual({
			value: "user@corp.com",
		});

		const lowercaseUuid = prop
			.string()
			.uuid()
			.pattern(/^[^A-F]+$/);
		expect(
			lowercaseUuid["~standard"].validate(
				"550E8400-E29B-41D4-A716-446655440000",
			),
		).toHaveProperty("issues");
		expect(
			lowercaseUuid["~standard"].validate(
				"550e8400-e29b-41d4-a716-446655440000",
			),
		).toEqual({ value: "550e8400-e29b-41d4-a716-446655440000" });
	});

	it("keeps every chained length refinement", () => {
		const schema = prop.string().min(5).nonempty();
		expect(schema["~standard"].validate("ab")).toEqual({
			issues: [{ message: "String must be at least 5 characters" }],
		});
		expect(schema["~standard"].validate("abcde")).toEqual({ value: "abcde" });
		expect(prop.string().max(3).min(2)["~standard"].validate("abcd")).toEqual({
			issues: [{ message: "String must be at most 3 characters" }],
		});
		expect(prop.string().length(4).min(2)["~standard"].validate("abc")).toEqual(
			{ issues: [{ message: "String must be at least 4 characters" }] },
		);
	});

	it("checks lengths before URL syntax and patterns regardless of chaining order", () => {
		const schema = prop
			.string()
			.pattern(/^https:/)
			.url()
			.min(12);
		expect(schema["~standard"].validate("ftp://a")).toEqual({
			issues: [{ message: "String must be at least 12 characters" }],
		});
		expect(schema["~standard"].validate("ftp://example.com")).toEqual({
			issues: [{ message: "Invalid URL" }],
		});
		expect(schema["~standard"].validate("http://example.com")).toEqual({
			issues: [{ message: "String must match pattern /^https:/" }],
		});
	});
});

describe("prop.number()", () => {
	it("should validate numbers", () => {
		const schema = prop.number();
		expect(schema["~standard"].validate(42)).toEqual({ value: 42 });
	});

	it("should reject non-numbers", () => {
		const schema = prop.number();
		const result = schema["~standard"].validate("42");
		expect(result).toHaveProperty("issues");
	});
	it.each([Infinity, -Infinity])(
		"should reject nonfinite number %s",
		(value) => {
			for (const schema of [
				prop.number(),
				prop.number().positive(),
				prop.number().negative(),
			]) {
				expect(schema["~standard"].validate(value)).toEqual({
					issues: [{ message: "Expected finite number" }],
				});
			}
		},
	);

	it("should validate max", () => {
		const schema = prop.number().max(10);
		expect(schema["~standard"].validate(15)).toHaveProperty("issues");
		expect(schema["~standard"].validate(10)).toEqual({ value: 10 });
		expect(schema["~standard"].validate(5)).toEqual({ value: 5 });
	});

	it("should validate int", () => {
		const schema = prop.number().int();
		expect(schema["~standard"].validate(3.14)).toHaveProperty("issues");
		expect(schema["~standard"].validate(42)).toEqual({ value: 42 });
	});

	it("should validate positive", () => {
		const schema = prop.number().positive();
		expect(schema["~standard"].validate(0)).toHaveProperty("issues");
		expect(schema["~standard"].validate(-1)).toHaveProperty("issues");
		expect(schema["~standard"].validate(1)).toEqual({ value: 1 });
	});

	it("should validate nonnegative", () => {
		const schema = prop.number().nonnegative();
		expect(schema["~standard"].validate(-1)).toHaveProperty("issues");
		expect(schema["~standard"].validate(0)).toEqual({ value: 0 });
		expect(schema["~standard"].validate(1)).toEqual({ value: 1 });
	});

	it("should validate negative", () => {
		const schema = prop.number().negative();
		expect(schema["~standard"].validate(0)).toHaveProperty("issues");
		expect(schema["~standard"].validate(1)).toHaveProperty("issues");
		expect(schema["~standard"].validate(-1)).toEqual({ value: -1 });
	});

	it("keeps every chained bound", () => {
		const schema = prop.number().min(10).positive();
		expect(schema["~standard"].validate(1)).toEqual({
			issues: [{ message: "Number must be >= 10" }],
		});
		expect(schema["~standard"].validate(10)).toEqual({ value: 10 });
		expect(prop.number().positive().min(-5)["~standard"].validate(-1)).toEqual({
			issues: [{ message: "Number must be > 0" }],
		});
		expect(prop.number().max(-10).negative()["~standard"].validate(-1)).toEqual(
			{ issues: [{ message: "Number must be <= -10" }] },
		);
		expect(prop.number().negative().max(5)["~standard"].validate(0)).toEqual({
			issues: [{ message: "Number must be < 0" }],
		});
		expect(
			prop.number().nonnegative().int()["~standard"].validate(0.5),
		).toEqual({ issues: [{ message: "Expected integer" }] });
	});

	it("names the failed rule for NaN and sign constraints", () => {
		expect(prop.number()["~standard"].validate(Number.NaN)).toEqual({
			issues: [{ message: "Expected number, got NaN" }],
		});
	});

	it("should support default", () => {
		const schema = prop.number().default(0);
		expect(schema["~standard"].validate(undefined)).toEqual({ value: 0 });
	});
});

describe("prop.date()", () => {
	it("should validate Date instances", () => {
		const schema = prop.date();
		const date = new Date("2026-01-01T00:00:00.000Z");
		expect(schema["~standard"].validate(date)).toEqual({ value: date });
	});

	it("should reject non-Date values", () => {
		const schema = prop.date();
		expect(schema["~standard"].validate("2026-01-01")).toHaveProperty("issues");
		expect(schema["~standard"].validate(1711929600000)).toHaveProperty(
			"issues",
		);
	});

	it("should reject invalid Date instances", () => {
		const schema = prop.date();
		expect(schema["~standard"].validate(new Date("invalid"))).toHaveProperty(
			"issues",
		);
	});

	it("should validate inclusive min and max bounds", () => {
		const min = new Date("2026-01-01T00:00:00.000Z");
		const max = new Date("2026-12-31T23:59:59.999Z");
		const schema = prop.date().min(min).max(max);

		expect(schema["~standard"].validate(min)).toEqual({ value: min });
		expect(schema["~standard"].validate(max)).toEqual({ value: max });
		expect(
			schema["~standard"].validate(new Date("2025-12-31T23:59:59.999Z")),
		).toHaveProperty("issues");
		expect(
			schema["~standard"].validate(new Date("2027-01-01T00:00:00.000Z")),
		).toHaveProperty("issues");
	});

	it("keeps every chained date bound", () => {
		const schema = prop
			.date()
			.min(new Date("2026-03-01T00:00:00.000Z"))
			.min(new Date("2026-01-01T00:00:00.000Z"));
		expect(
			schema["~standard"].validate(new Date("2026-02-01T00:00:00.000Z")),
		).toEqual({
			issues: [
				{ message: "Date must be on or after 2026-03-01T00:00:00.000Z" },
			],
		});
	});

	it.each([new Date("invalid"), "2026-01-01", 1_767_225_600_000, null])(
		"should reject the invalid min and max bound %s when configuring the schema",
		(bound) => {
			expect(() => prop.date().min(bound as Date)).toThrow(
				forgeFrameError(
					"VALIDATION",
					"prop.date().min() requires a valid Date",
				),
			);
			expect(() => prop.date().max(bound as Date)).toThrow(
				forgeFrameError(
					"VALIDATION",
					"prop.date().max() requires a valid Date",
				),
			);
		},
	);

	it("should snapshot min and max bounds at configuration time", () => {
		const min = new Date("2026-01-01T00:00:00.000Z");
		const max = new Date("2026-12-31T23:59:59.999Z");
		const schema = prop.date().min(min).max(max);

		min.setUTCFullYear(2030);
		max.setUTCFullYear(2025);

		const inRange = new Date("2026-06-01T12:00:00.000Z");
		expect(schema["~standard"].validate(inRange)).toEqual({ value: inRange });
	});
});

describe("prop.boolean()", () => {
	it("should validate booleans", () => {
		const schema = prop.boolean();
		expect(schema["~standard"].validate(true)).toEqual({ value: true });
		expect(schema["~standard"].validate(false)).toEqual({ value: false });
	});

	it("should reject non-booleans", () => {
		const schema = prop.boolean();
		expect(schema["~standard"].validate(1)).toHaveProperty("issues");
		expect(schema["~standard"].validate("true")).toHaveProperty("issues");
	});
});

describe("prop.function()", () => {
	it("evaluates default factories once without invoking the returned callback", () => {
		const callback = vi.fn(() => 42);
		const factory = vi.fn(() => callback);
		const original = prop.function({ args: [], returns: prop.number() });
		const defaulted = original.default(factory);
		expect(defaulted["~standard"].validate(undefined)).toEqual({
			value: callback,
		});
		expect(factory).toHaveBeenCalledOnce();
		expect(callback).not.toHaveBeenCalled();
		expect(original["~standard"].validate(undefined)).toHaveProperty("issues");
	});

	it("rejects invalid callback factory results and permits declared presence values", () => {
		// @ts-expect-error Invalid JavaScript default factories must still fail at runtime.
		const invalid = prop.function({ args: [] }).default(() => 42);
		expect(invalid["~standard"].validate(undefined)).toEqual({
			issues: [{ message: "Expected function, got number" }],
		});
		// @ts-expect-error A required callback cannot default to undefined.
		const missing = prop.function({ args: [] }).default(() => undefined);
		expect(missing["~standard"].validate(undefined)).toHaveProperty("issues");
		expect(
			prop
				.function({ args: [] })
				.optional()
				.default(() => undefined)
				["~standard"].validate(undefined),
		).toEqual({ value: undefined });
		expect(
			prop.function
				.unchecked()
				.nullable()
				.default(null)
				["~standard"].validate(undefined),
		).toEqual({ value: null });
		expect(
			prop
				.function({ args: [] })
				.nullable()
				.default(() => null)
				["~standard"].validate(undefined),
		).toEqual({ value: null });
	});

	it("preserves callback defaults through fluent clones and nested shapes", () => {
		const callback = () => 42;
		const schema = prop
			.function({ args: [], returns: prop.number() })
			.default(() => callback)
			.optional()
			.nullable();
		expect(schema["~standard"].validate(undefined)).toEqual({
			value: callback,
		});
		expect(schema["~standard"].validate(null)).toEqual({ value: null });
		expect(prop.object({ callback: schema })["~standard"].validate({})).toEqual(
			{ value: { callback } },
		);
	});

	it("should validate functions", () => {
		const fn = () => {};
		const schema = prop.function.unchecked();
		expect(schema["~standard"].validate(fn)).toEqual({ value: fn });
	});

	it("should reject non-functions", () => {
		const schema = prop.function.unchecked();
		expect(schema["~standard"].validate("not a function")).toHaveProperty(
			"issues",
		);
		expect(schema["~standard"].validate({})).toHaveProperty("issues");
	});
});

describe("composite schema construction", () => {
	it.each([undefined, "string", { "~standard": {} }])(
		"rejects a missing nested schema (%j) when the composite is built",
		(nested) => {
			// @ts-expect-error JavaScript callers can pass a value that is not a schema.
			expect(() => prop.object({ name: nested })).toThrow(
				forgeFrameError(
					"VALIDATION",
					'prop.object(shape) requires a schema for "name". Use prop.any() for a field that is deliberately unchecked.',
				),
			);
			// @ts-expect-error JavaScript callers can pass a value that is not a schema.
			expect(() => prop.record(nested)).toThrow(
				forgeFrameError(
					"VALIDATION",
					"prop.record(value) requires a value schema. Use prop.any<Record<string, T>>() for a record whose values are deliberately unchecked.",
				),
			);
			// @ts-expect-error JavaScript callers can pass a value that is not a schema.
			expect(() => prop.tuple(prop.string(), nested)).toThrow(
				forgeFrameError(
					"VALIDATION",
					"prop.tuple() requires a schema at position 1. Use prop.any() for a value that is deliberately unchecked.",
				),
			);
			// @ts-expect-error JavaScript callers can pass a value that is not a schema.
			expect(() => prop.union(prop.string(), nested)).toThrow(
				forgeFrameError(
					"VALIDATION",
					"prop.union() requires a schema at position 1",
				),
			);
		},
	);
});

describe("prop.array(item)", () => {
	it("requires an item schema at runtime", () => {
		for (const item of [undefined, "string", { "~standard": {} }]) {
			// @ts-expect-error JavaScript callers can pass a value that is not a schema.
			expect(() => prop.array(item)).toThrow(
				forgeFrameError(
					"VALIDATION",
					"prop.array(item) requires an item schema. Use prop.any<T[]>() for an array whose items are deliberately unchecked.",
				),
			);
		}
	});
	it("should reject non-arrays", () => {
		const schema = prop.array(prop.any());
		expect(schema["~standard"].validate("not an array")).toHaveProperty(
			"issues",
		);
		expect(schema["~standard"].validate({})).toHaveProperty("issues");
	});

	it("should validate array items", () => {
		const schema = prop.array(prop.string());
		expect(schema["~standard"].validate(["a", "b", "c"])).toEqual({
			value: ["a", "b", "c"],
		});
		expect(schema["~standard"].validate(["a", 1, "c"])).toHaveProperty(
			"issues",
		);
	});

	it("should include path in item validation errors", async () => {
		const schema = prop.array(prop.string());
		const result = await schema["~standard"].validate(["a", 1, "c"]);
		if (!result.issues) throw new Error("Expected validation issues");
		expect(result.issues[0]?.path).toEqual([1]);
	});

	it("should validate max length", () => {
		const schema = prop.array(prop.number()).max(2);
		expect(schema["~standard"].validate([1, 2, 3])).toHaveProperty("issues");
		expect(schema["~standard"].validate([1, 2])).toEqual({ value: [1, 2] });
	});

	it("should validate nonempty", () => {
		const schema = prop.array(prop.number()).nonempty();
		expect(schema["~standard"].validate([])).toHaveProperty("issues");
		expect(schema["~standard"].validate([1])).toEqual({ value: [1] });
	});

	it("keeps every chained length refinement", () => {
		const schema = prop.array(prop.number()).min(3).nonempty();
		expect(schema["~standard"].validate([1])).toEqual({
			issues: [{ message: "Array must have at least 3 items" }],
		});
		expect(schema["~standard"].validate([1, 2, 3])).toEqual({
			value: [1, 2, 3],
		});
		expect(
			prop.array(prop.number()).max(1).min(0)["~standard"].validate([1, 2]),
		).toEqual({
			issues: [{ message: "Array must have at most 1 items" }],
		});
	});

	it("copies array, plain-object and Date defaults for each use", () => {
		const startsAt = new Date(0);
		const shared = { tags: ["a"], startsAt };
		const schema = prop
			.object({ tags: prop.array(prop.string()), startsAt: prop.date() })
			.default(shared);
		const first = schema["~standard"].validate(undefined) as {
			value: typeof shared;
		};
		const second = schema["~standard"].validate(undefined) as {
			value: typeof shared;
		};
		expect(first.value).toEqual(shared);
		expect(first.value).not.toBe(shared);
		expect(first.value.tags).not.toBe(second.value.tags);
		expect(first.value.startsAt).not.toBe(startsAt);
		expect(first.value.startsAt.getTime()).toBe(0);
	});

	it("returns a class instance default itself, because copying would change it", () => {
		class Client {}
		const client = new Client();
		const schema = prop.any<{ client: Client }>().default({ client });
		expect(schema["~standard"].validate(undefined)).toEqual({
			value: { client: expect.toSatisfy((value) => value === client) },
		});
	});

	it("copies cyclic and shared references in a default once", () => {
		type Node = {
			child: { name: string };
			again?: { name: string };
			self?: Node;
		};
		const child = { name: "leaf" };
		const shared: Node = { child, again: child };
		shared.self = shared;
		const schema = prop.any<Node>().default(shared);
		const { value } = schema["~standard"].validate(undefined) as {
			value: Node;
		};
		expect(value).not.toBe(shared);
		expect(value.self).toBe(value);
		expect(value.again).toBe(value.child);
		expect(value.child).not.toBe(child);
	});

	it("keeps a shared Date shared and array holes empty when copying a default", () => {
		const startsAt = new Date(0);
		// Index 1 stays a hole, the case under test.
		const sparse: unknown[] = [1];
		sparse[2] = 3;
		const schema = prop
			.any<{ start: Date; end: Date; sparse: unknown[] }>()
			.default({ start: startsAt, end: startsAt, sparse });
		const { value } = schema["~standard"].validate(undefined) as {
			value: { start: Date; end: Date; sparse: unknown[] };
		};
		expect(value.start).not.toBe(startsAt);
		expect(value.end).toBe(value.start);
		expect(value.sparse).not.toBe(sparse);
		expect(1 in value.sparse).toBe(false);
		expect(value.sparse).toHaveLength(3);
	});

	it("keeps an own __proto__ key as an own key when copying a default", () => {
		const parsed = JSON.parse('{"__proto__":{"polluted":true},"name":"x"}');
		const schema = prop.any<Record<string, unknown>>().default(parsed);
		const { value } = schema["~standard"].validate(undefined) as {
			value: Record<string, unknown>;
		};
		expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
		expect(Object.hasOwn(value, "__proto__")).toBe(true);
		expect(value.polluted).toBeUndefined();
		expect(Object.getOwnPropertyDescriptor(value, "__proto__")?.value).toEqual({
			polluted: true,
		});
	});
});

describe("prop.tuple()", () => {
	it("keeps its item schemas when cloned", () => {
		const schema = prop.tuple(prop.string().min(2), prop.number());
		for (const clone of [schema.optional(), schema.nullable()]) {
			expect(clone["~standard"].validate(["ok", 1])).toEqual({
				value: ["ok", 1],
			});
			expect(clone["~standard"].validate(["x", 1])).toHaveProperty("issues");
		}
	});
	it("should reject tuples with incorrect length", () => {
		const schema = prop.tuple(prop.string(), prop.number());
		expect(schema["~standard"].validate(["x"])).toHaveProperty("issues");
		expect(schema["~standard"].validate(["x", 1, true])).toHaveProperty(
			"issues",
		);
	});

	it("should include path in item validation errors", async () => {
		const schema = prop.tuple(prop.string(), prop.number().int());
		const result = await schema["~standard"].validate(["x", 1.5]);
		if (!result.issues) throw new Error("Expected validation issues");
		expect(result.issues[0]?.path).toEqual([1]);
	});

	it("should support empty tuples", () => {
		const schema = prop.tuple();
		expect(schema["~standard"].validate([])).toEqual({ value: [] });
		expect(schema["~standard"].validate(["x"])).toHaveProperty("issues");
	});
});

describe("prop.object(shape)", () => {
	it("requires a shape at runtime", () => {
		for (const shape of [undefined, null, [], "shape"]) {
			// @ts-expect-error JavaScript callers can pass a value that is not a shape.
			expect(() => prop.object(shape)).toThrow(
				forgeFrameError(
					"VALIDATION",
					"prop.object(shape) requires a shape. Use prop.record(value) for dictionaries, or prop.any<T>() for an object that is deliberately unchecked.",
				),
			);
		}
	});

	it("snapshots shape constraints before caller mutations or presence cloning", () => {
		const shape = { name: prop.string().min(2) };
		const schema = prop.object(shape).strict();
		const optional = schema.optional();
		shape.name = prop.string().min(20);
		for (const retained of [schema, optional, schema.nullable()]) {
			expect(retained["~standard"].validate({ name: "ok" })).toEqual({
				value: { name: "ok" },
			});
			expect(retained["~standard"].validate({ name: "x" })).toHaveProperty(
				"issues",
			);
		}
	});
	it.each(["toString", "constructor", "hasOwnProperty"])(
		"treats omitted %s as missing in nested objects",
		(key) => {
			for (const strict of [false, true]) {
				for (const input of [{}, Object.create(null)]) {
					const optional = prop.object({ [key]: prop.string().optional() });
					const fallback = prop.object({
						[key]: prop.string().default("fallback"),
					});
					expect(
						(strict ? optional.strict() : optional)["~standard"].validate(
							input,
						),
					).toEqual({ value: {} });
					expect(
						(strict ? fallback.strict() : fallback)["~standard"].validate(
							input,
						),
					).toEqual({ value: { [key]: "fallback" } });
					expect(optional["~standard"].validate({ [key]: "supplied" })).toEqual(
						{ value: { [key]: "supplied" } },
					);
				}
			}
		},
	);

	it("does not admit inherited required fields or execute inherited getters", () => {
		const input = Object.create({
			get name() {
				throw new Error("Inherited getter must not run");
			},
		});
		const schema = prop.object({ name: prop.string() });
		expect(schema["~standard"].validate(input)).toEqual({
			issues: [{ message: "Required", path: ["name"] }],
		});
	});

	it.each([
		["Date", new Date(0), "toJSON() method"],
		["URL", new URL("https://example.com"), "toJSON() method"],
		[
			"class with toJSON()",
			new (class {
				name = "Ann";
				token = "SECRET";
				toJSON() {
					return { name: this.name };
				}
			})(),
			"toJSON() method",
		],
		["Map", new Map([["name", "Ann"]]), "got Map"],
		["Set", new Set(["Ann"]), "got Set"],
		["RegExp", /ann/, "got RegExp"],
		["Promise", Promise.resolve({ name: "Ann" }), "got Promise"],
	])(
		"rejects a %s instead of flattening it to its own fields",
		(_kind, value, message) => {
			const schema = prop.object({ name: prop.string().optional() });
			for (const candidate of [schema, schema.strict()]) {
				expect(candidate["~standard"].validate(value)).toEqual({
					issues: [{ message: expect.stringContaining(message) }],
				});
			}
		},
	);

	it("accepts class instances without toJSON() by their own fields", () => {
		class User {
			name = "Ann";
		}
		expect(
			prop.object({ name: prop.string() })["~standard"].validate(new User()),
		).toEqual({ value: { name: "Ann" } });
	});

	it("should preserve unknown own keys without inheriting or changing object prototypes", () => {
		const input = JSON.parse(
			'{"constructor":"constructor-value","toString":"string-value","hasOwnProperty":"own-value","__proto__":{"injected":true}}',
		);
		for (const shape of [{}, Object.create(null)]) {
			const schema = prop.object(shape);
			const result = schema["~standard"].validate(input);
			expect(result).toEqual({ value: input });
			expect("value" in result).toBe(true);
			if ("value" in result && result.value !== undefined) {
				expect(Object.getPrototypeOf(result.value)).toBe(Object.prototype);
				expect(Object.hasOwn(result.value, "__proto__")).toBe(true);
			}
		}
	});
	it("should reject non-objects", () => {
		const schema = prop.object({});
		expect(schema["~standard"].validate("not an object")).toHaveProperty(
			"issues",
		);
		expect(schema["~standard"].validate(null)).toHaveProperty("issues");
		expect(schema["~standard"].validate([1, 2])).toHaveProperty("issues");
	});

	it("should include path in shape validation errors", async () => {
		const schema = prop.object({
			user: prop.object({
				email: prop.string().email(),
			}),
		});
		const result = await schema["~standard"].validate({
			user: { email: "invalid" },
		});
		if (!result.issues) throw new Error("Expected validation issues");
		expect(result.issues[0]?.path).toEqual(["user", "email"]);
	});

	it("should reject extra keys in strict mode", () => {
		const schema = prop
			.object({
				name: prop.string(),
			})
			.strict();
		expect(schema["~standard"].validate({ name: "John", extra: true })).toEqual(
			{
				issues: [{ message: "Unknown key: extra", path: ["extra"] }],
			},
		);
	});
});

describe("prop.record()", () => {
	it("should validate record values", () => {
		const schema = prop.record(prop.number());
		expect(schema["~standard"].validate({ a: 1, b: 2 })).toEqual({
			value: { a: 1, b: 2 },
		});
	});

	it("should reject non-plain objects", () => {
		const schema = prop.record(prop.number());
		expect(schema["~standard"].validate([1, 2])).toHaveProperty("issues");
		expect(
			schema["~standard"].validate(new Date("2026-01-01T00:00:00.000Z")),
		).toHaveProperty("issues");
	});

	it("should support default", () => {
		const schema = prop.record(prop.number()).default({});
		expect(schema["~standard"].validate(undefined)).toEqual({ value: {} });
	});

	it.each<[string, PropertyDescriptor]>([
		["setter", { set: () => expect.unreachable("inherited setter ran") }],
		["read-only property", { value: "inherited", writable: false }],
	])(
		"stores a key as an own field despite an inherited %s",
		(_, descriptor) => {
			const input = { inheritedKey: "own" };
			const schemas = [
				prop.record(prop.string()),
				prop.object({ inheritedKey: prop.string() }),
				prop.object({}),
			];
			Object.defineProperty(Object.prototype, "inheritedKey", {
				configurable: true,
				...descriptor,
			});
			try {
				for (const schema of schemas) {
					const { value } = schema["~standard"].validate(input) as {
						value: object;
					};
					expect(
						Object.getOwnPropertyDescriptor(value, "inheritedKey"),
					).toEqual({
						configurable: true,
						enumerable: true,
						writable: true,
						value: "own",
					});
				}
			} finally {
				Reflect.deleteProperty(Object.prototype, "inheritedKey");
			}
		},
	);

	it("should preserve hostile keys as safe own properties", () => {
		const schema = prop.record(prop.string());
		const input = Object.create(null) as Record<string, unknown>;
		// Without a prototype there is no __proto__ setter, so this is an own data property.
		Reflect.set(input, "__proto__", "proto-value");
		Reflect.set(input, "constructor", "ctor-value");
		input.prototype = "prototype-value";

		const result = schema["~standard"].validate(input);
		expect(result).toHaveProperty("value");

		const validated = (result as { value: Record<string, unknown> }).value;
		expect(Object.getPrototypeOf(validated)).toBe(Object.prototype);
		expect(Object.hasOwn(validated, "__proto__")).toBe(true);
		expect(Object.hasOwn(validated, "constructor")).toBe(true);
		expect(Object.hasOwn(validated, "prototype")).toBe(true);
		expect(Reflect.get(validated, "__proto__")).toBe("proto-value");
		expect(validated.constructor).toBe("ctor-value");
		expect(validated.prototype).toBe("prototype-value");
	});
});

describe("prop.literal()", () => {
	it("preserves a literal's accepted value across optional/default clones without mutating the original", () => {
		const original = prop.literal("active");
		const optional = original.optional();
		const fallback = optional.default("active");
		expect(optional["~standard"].validate("active")).toEqual({
			value: "active",
		});
		expect(optional["~standard"].validate("inactive")).toHaveProperty("issues");
		expect(fallback["~standard"].validate("inactive")).toHaveProperty("issues");
		expect(fallback["~standard"].validate(undefined)).toEqual({
			value: "active",
		});
		expect(optional["~standard"].validate(undefined)).toEqual({
			value: undefined,
		});
		expect(original["~standard"].validate(undefined)).toHaveProperty("issues");
	});

	it("should validate exact number match", () => {
		const schema = prop.literal(42);
		expect(schema["~standard"].validate(42)).toEqual({ value: 42 });
		expect(schema["~standard"].validate(43)).toHaveProperty("issues");
	});

	it("should validate exact boolean match", () => {
		const schema = prop.literal(true);
		expect(schema["~standard"].validate(true)).toEqual({ value: true });
		expect(schema["~standard"].validate(false)).toHaveProperty("issues");
	});

	it.each([
		["prop.literal()", prop.literal(Number.NaN), prop.literal(0)],
		["prop.enum()", prop.enum([Number.NaN]), prop.enum([0])],
	])("%s accepts NaN for NaN, and either zero for zero", (_name, nan, zero) => {
		expect(nan["~standard"].validate(Number.NaN)).toEqual({
			value: Number.NaN,
		});
		expect(nan["~standard"].validate(0)).toHaveProperty("issues");
		expect(zero["~standard"].validate(-0)).toEqual({ value: -0 });
	});
});

describe("rejected values in literal and enum messages", () => {
	it.each([
		[Number.NaN, "NaN"],
		[Number.POSITIVE_INFINITY, "Infinity"],
		["NaN", '"NaN"'],
		[false, "false"],
	])("names %s as it was given", (value, shown) => {
		expect(prop.literal(1)["~standard"].validate(value)).toEqual({
			issues: [{ message: `Expected 1, got ${shown}` }],
		});
		expect(prop.enum([1, Number.NaN])["~standard"].validate("x")).toEqual({
			issues: [{ message: 'Expected one of [1, NaN], got "x"' }],
		});
	});
});

describe("prop.string().pattern() flags", () => {
	it.each(["y", "gy"])("anchors a pattern with the %s flags", (flags) => {
		const pattern = new RegExp("ab", flags);
		pattern.lastIndex = 1;
		const schema = prop.string().pattern(pattern);
		expect(schema["~standard"].validate("abc")).toEqual({ value: "abc" });
		expect(schema["~standard"].validate("xab")).toHaveProperty("issues");
		expect(pattern.lastIndex).toBe(1);
	});
});

describe("prop.string().pattern() arguments", () => {
	it.each([
		["a string", "^[a-z]+$", "string"],
		["nothing", undefined, "undefined"],
		["an object like a pattern", { source: "a", flags: "" }, "object"],
	])("refuses %s, which would accept every text", (_name, pattern, kind) => {
		expect(() => prop.string().pattern(pattern as unknown as RegExp)).toThrow(
			expect.objectContaining({
				code: "VALIDATION",
				message: `prop.string().pattern() requires a regular expression, such as /^[a-z]+$/, got ${kind}`,
			}),
		);
	});
});

describe("prop.enum()", () => {
	it.each(["null prototype", "shadowed iterator"])(
		"snapshots indexed allowed values with a %s",
		(arrayKind) => {
			const values = ["pending", "active"] as const;
			if (arrayKind === "null prototype") Object.setPrototypeOf(values, null);
			else
				Object.defineProperty(values, Symbol.iterator, {
					value: () => ["corrupted"][Symbol.iterator](),
				});

			const schema = prop.enum(values);
			for (const retained of [
				schema,
				schema.optional(),
				schema.nullable(),
				schema.default("pending"),
			]) {
				for (const value of ["pending", "active"])
					expect(retained["~standard"].validate(value)).toEqual({ value });
				expect(retained["~standard"].validate("corrupted")).toEqual({
					issues: [
						{
							message: 'Expected one of ["pending", "active"], got "corrupted"',
						},
					],
				});
			}
		},
	);
	it("keeps allowed values and fluent clones stable when the input array changes", () => {
		const values: Array<"pending" | "active"> = ["pending"];
		const schema = prop.enum(values);
		values.splice(0, 1, "active");

		for (const candidate of [
			schema,
			schema.optional(),
			schema.nullable(),
			schema.default("pending"),
		]) {
			expect(candidate["~standard"].validate("pending")).toEqual({
				value: "pending",
			});
			expect(candidate["~standard"].validate("active")).toEqual({
				issues: [{ message: 'Expected one of ["pending"], got "active"' }],
			});
		}
	});
	it("should validate number enum values", () => {
		const schema = prop.enum([1, 2, 3] as const);
		expect(schema["~standard"].validate(2)).toEqual({ value: 2 });
		expect(schema["~standard"].validate(4)).toHaveProperty("issues");
	});
});

describe("prop.union()", () => {
	it("requires at least one schema", () => {
		// @ts-expect-error JavaScript callers can omit every schema.
		expect(() => prop.union()).toThrow(
			forgeFrameError(
				"VALIDATION",
				"prop.union() requires at least one schema",
			),
		);
	});

	it("keeps its branches when cloned", () => {
		const schema = prop.union(prop.string().min(2), prop.number());
		for (const clone of [
			schema.optional(),
			schema.nullable(),
			schema.default("ok"),
		]) {
			expect(clone["~standard"].validate("ok")).toEqual({ value: "ok" });
			expect(clone["~standard"].validate(2)).toEqual({ value: 2 });
			expect(clone["~standard"].validate("x")).toHaveProperty("issues");
		}
	});
	it.each([prop.literal("ok"), prop.enum(["ok"])])(
		"continues past rejection without serializing circular objects or calling toJSON",
		(branch) => {
			const circular: { self?: unknown } = {};
			circular.self = circular;
			const custom = {
				toJSON: () => {
					throw new Error("unexpected serialization");
				},
			};
			const schema = prop.union(branch, prop.any());
			expect(schema["~standard"].validate(circular)).toEqual({
				value: circular,
			});
			expect(schema["~standard"].validate(custom)).toEqual({ value: custom });
			expect(branch["~standard"].validate(circular)).toHaveProperty("issues");
		},
	);
	it.each([prop.literal("ok"), prop.enum(["ok"])])(
		"continues past a rejected literal or enum for a BigInt input",
		(branch) => {
			const schema = prop.union(branch, prop.any());
			expect(schema["~standard"].validate(1n)).toEqual({ value: 1n });
		},
	);
	it("should aggregate issues when all branches fail", () => {
		const schema = prop.union(prop.string().min(3), prop.number().int());
		expect(schema["~standard"].validate(1.5)).toEqual({
			issues: [
				{ message: "Expected string, got number" },
				{ message: "Expected integer" },
			],
		});
	});

	it("should preserve nested issue paths from each branch", async () => {
		const schema = prop.union(
			prop.object({ age: prop.number() }),
			prop.object({ name: prop.string() }),
		);
		const result = await schema["~standard"].validate({ age: "old" });
		if (!result.issues) throw new Error("Expected validation issues");
		const paths = result.issues.map((issue) => issue.path);

		expect(paths).toContainEqual(["age"]);
		expect(paths).toContainEqual(["name"]);
	});

	it("should allow branch-level optional schemas to match undefined", () => {
		const schema = prop.union(prop.string(), prop.number().optional());
		expect(schema["~standard"].validate(undefined)).toEqual({
			value: undefined,
		});
	});

	it("should allow branch-level nullable schemas to match null", () => {
		const schema = prop.union(prop.string(), prop.number().nullable());
		expect(schema["~standard"].validate(null)).toEqual({ value: null });
	});

	it("should allow branch-level defaults to resolve undefined", () => {
		const schema = prop.union(prop.string(), prop.number().default(7));
		expect(schema["~standard"].validate(undefined)).toEqual({ value: 7 });
	});

	it("should apply outer union modifiers before branch-level nullish behavior", () => {
		const defaultSchema = prop
			.union(prop.string(), prop.number().default(7))
			.default("outer");
		expect(defaultSchema["~standard"].validate(undefined)).toEqual({
			value: "outer",
		});

		const optionalSchema = prop
			.union(prop.string(), prop.number().default(7))
			.optional();
		expect(optionalSchema["~standard"].validate(undefined)).toEqual({
			value: undefined,
		});

		const nullableSchema = prop.union(prop.string(), prop.number()).nullable();
		expect(nullableSchema["~standard"].validate(null)).toEqual({ value: null });
	});
});

describe("prop.any()", () => {
	it("should accept any value", () => {
		const schema = prop.any();
		expect(schema["~standard"].validate("string")).toEqual({ value: "string" });
		expect(schema["~standard"].validate(123)).toEqual({ value: 123 });
		expect(schema["~standard"].validate({ a: 1 })).toEqual({ value: { a: 1 } });
		expect(schema["~standard"].validate(null)).toEqual({ value: null });
	});

	it("should still require value when not optional", () => {
		const schema = prop.any();
		expect(schema["~standard"].validate(undefined)).toHaveProperty("issues");
	});
});

describe("integration with normalizeProps", () => {
	it.each([
		{
			schema: "prop.string()",
			definition: prop.string(),
			valid: "John",
			invalid: 123,
			message: "Validation failed: value: Expected string, got number",
		},
		{
			schema: "prop.enum()",
			definition: prop.enum(["pending", "active"] as const),
			valid: "active",
			invalid: "invalid",
			message: "Validation failed: value: Expected one of",
		},
		{
			schema: "prop.union()",
			definition: prop.union(prop.string(), prop.number()),
			valid: 42,
			invalid: true,
			message: "Validation failed: value: Expected string, got boolean",
		},
		{
			schema: "prop.array(item)",
			definition: prop.array(prop.string()),
			valid: ["a", "b", "c"],
			invalid: ["a", 1, "c"],
			message: "Validation failed: value.1: Expected string, got number",
		},
		{
			schema: "prop.record()",
			definition: prop.record(prop.string()),
			valid: { authorization: "token" },
			invalid: { authorization: 123 },
			message:
				"Validation failed: value.authorization: Expected string, got number",
		},
		{
			schema: "prop.date()",
			definition: prop.date().min(new Date("2026-01-01T00:00:00.000Z")),
			valid: new Date("2026-01-02T00:00:00.000Z"),
			invalid: "2026-01-02",
			message: "Validation failed: value: Expected Date, got string",
		},
		{
			schema: "prop.tuple() given a non-array",
			definition: prop.tuple(prop.number(), prop.number()),
			valid: [1, 2],
			invalid: "1,2",
			message: "Validation failed: value: Expected tuple, got string",
		},
		{
			schema: "prop.tuple()",
			definition: prop.tuple(prop.number(), prop.number()),
			valid: [10, 20],
			invalid: [10, "20"],
			message: "Validation failed: value.1: Expected number, got string",
		},
	])(
		"$schema accepts a valid component prop and rejects an invalid one",
		({ definition, valid, invalid, message }) => {
			const definitions: PropsDefinition<{ value: unknown }> = {
				value: definition,
			};

			expect(() => normalizeProps({ value: valid }, definitions)).not.toThrow();
			expect(() => normalizeProps({ value: invalid }, definitions)).toThrow(
				forgeFrameError("VALIDATION", message),
			);
		},
	);

	it("should work with nested prop.object()", () => {
		type UserConfig = {
			config: {
				theme: string;
				debug: boolean;
			};
		};

		const definitions = {
			config: prop.object({
				theme: prop.string().default("light"),
				debug: prop.boolean().default(false),
			}),
		} satisfies PropsDefinition<UserConfig>;

		const input: InferPropsInput<typeof definitions> = { config: {} };
		const props = normalizeProps(input, definitions);
		expect(props.config).toEqual({ theme: "light", debug: false });
	});
});
