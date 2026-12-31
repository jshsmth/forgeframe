/**
 * Unit tests for Standard Schema utilities and schema-aware props validation.
 *
 * Covers schema shape detection, validation success/failure formatting, async schema guardrails, and normalizeProps integration.
 */
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { normalizeProps } from "@/props/normalize";
import { type PropSchema, prop } from "@/props/prop";
import {
	isStandardSchema,
	type StandardSchemaV1,
	type StandardSchemaV1Result,
	validateWithSchema,
} from "@/props/schema";
import type { PropsDefinition } from "@/types";
import { forgeFrameError } from "../forgeframe-error";

function createMockSchema<T>(
	validator: (value: unknown) => StandardSchemaV1Result<T>,
): StandardSchemaV1<unknown, T> {
	return {
		"~standard": {
			version: 1,
			vendor: "test",
			validate: validator,
		},
	};
}

describe("isStandardSchema", () => {
	it("should identify valid Standard Schema objects", () => {
		const schema = createMockSchema(() => ({ value: "test" }));
		expect(isStandardSchema(schema)).toBe(true);
	});

	it("should reject null", () => {
		expect(isStandardSchema(null)).toBe(false);
	});

	it("should reject primitives", () => {
		expect(isStandardSchema("string")).toBe(false);
		expect(isStandardSchema(123)).toBe(false);
		expect(isStandardSchema(true)).toBe(false);
	});

	it("should reject objects with wrong version", () => {
		expect(
			isStandardSchema({
				"~standard": {
					version: 2,
					vendor: "test",
					validate: () => ({ value: "test" }),
				},
			}),
		).toBe(false);
	});

	it("should reject objects without validate function", () => {
		expect(
			isStandardSchema({
				"~standard": {
					version: 1,
					vendor: "test",
				},
			}),
		).toBe(false);
	});

	it("should reject objects without vendor string", () => {
		expect(
			isStandardSchema({
				"~standard": {
					version: 1,
					validate: () => ({ value: "test" }),
				},
			}),
		).toBe(false);

		expect(
			isStandardSchema({
				"~standard": {
					version: 1,
					vendor: 123,
					validate: () => ({ value: "test" }),
				},
			}),
		).toBe(false);
	});

	it("should reject objects with null ~standard", () => {
		expect(isStandardSchema({ "~standard": null })).toBe(false);
	});
});

describe("validateWithSchema", () => {
	it("should return transformed value when schema transforms", () => {
		const schema = createMockSchema<string>((v) => ({
			value: String(v).toUpperCase(),
		}));
		const result = validateWithSchema(schema, "hello", "testProp");
		expect(result).toBe("HELLO");
	});

	it("should format multiple issues", () => {
		const schema = createMockSchema(() => ({
			issues: [{ message: "Error 1" }, { message: "Error 2" }],
		}));
		expect(() => validateWithSchema(schema, "bad", "testProp")).toThrow(
			forgeFrameError(
				"VALIDATION",
				"Validation failed: testProp: Error 1; testProp: Error 2",
			),
		);
	});

	it("should not crash on malformed path segments", () => {
		const schema = createMockSchema(() => ({
			issues: [
				{
					message: "Invalid value",
					// @ts-expect-error the spec requires a key; the formatter tolerates others
					path: [{ key: "users" }, { index: 1 }, { invalid: true }],
				},
			],
		}));
		expect(() => validateWithSchema(schema, {}, "payload")).toThrow(
			forgeFrameError(
				"VALIDATION",
				"Validation failed: payload.users.1.[object Object]: Invalid value",
			),
		);
	});

	it("should throw clear error for async schemas", () => {
		const schema: StandardSchemaV1<unknown, string> = {
			"~standard": {
				version: 1,
				vendor: "test-async",
				validate: () => Promise.resolve({ value: "test" }),
			},
		};
		expect(() => validateWithSchema(schema, "value", "asyncProp")).toThrow(
			forgeFrameError(
				"VALIDATION",
				/Prop "asyncProp" uses an async schema.*ForgeFrame only supports synchronous schema validation/,
			),
		);
	});

	it.each(["native", "foreign"])(
		"observes rejected %s schema promises at top-level and nested boundaries",
		async (realm) => {
			const rejected = (): Promise<{ value: string }> =>
				realm === "foreign"
					? runInNewContext('Promise.reject(new Error("Async schema failure"))')
					: Promise.reject(new Error("Async schema failure"));
			const schema: StandardSchemaV1<unknown, string> = {
				"~standard": {
					version: 1,
					vendor: "async-rejection",
					validate: rejected,
				},
			};
			expect(() => validateWithSchema(schema, "input", "name")).toThrow(
				forgeFrameError("VALIDATION", "uses an async schema"),
			);
			const nested = schema as PropSchema<string, unknown>;
			expect(() =>
				prop.object({ name: nested })["~standard"].validate({
					name: "input",
				}),
			).toThrow(
				forgeFrameError(
					"VALIDATION",
					"Async schema validation is not supported",
				),
			);
			// Vitest reports any unobserved rejection after this event-loop turn.
			await new Promise<void>((resolve) => setTimeout(resolve, 0));
		},
	);
});

describe("normalizeProps with schema", () => {
	it("should require a prop exactly when its schema rejects undefined", () => {
		const required = createMockSchema<string>((v) =>
			v === undefined
				? { issues: [{ message: "Required" }] }
				: { value: String(v) },
		);
		const lenient = createMockSchema<string>((v) => ({ value: String(v) }));

		expect(() =>
			normalizeProps({ name: undefined }, { name: { schema: required } }),
		).toThrow(
			forgeFrameError("VALIDATION", "Validation failed: name: Required"),
		);
		expect(() =>
			normalizeProps({ name: undefined }, { name: { schema: lenient } }),
		).not.toThrow();
	});

	it("should reject a schema that changes its own output", () => {
		// Each run prefixes the value, so the output does not validate unchanged.
		const schema = createMockSchema<string>((v) => ({
			value: `processed: ${v}`,
		}));

		const definitions: PropsDefinition<{ value: string }> = {
			value: { schema },
		};

		expect(() => normalizeProps({ value: "42" }, definitions)).toThrow(
			forgeFrameError(
				"VALIDATION",
				"Validation failed: value: the prop schema must accept its own output unchanged, because ForgeFrame validates delivered values with the same schema; the schema changed the value.",
			),
		);
	});
});
