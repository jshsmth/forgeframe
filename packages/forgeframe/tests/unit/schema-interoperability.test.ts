/**
 * Interoperability tests for Standard Schema support in `@/props/schema`.
 *
 * Covers minimal schema shape acceptance, callable schemas, and refusal of invalid values before rendering.
 */
import { afterEach, describe, expect, it } from "vitest";
import { clearComponents, create } from "@/core/component";
import { normalizeProps } from "@/props/normalize";
import { isStandardSchema, type StandardSchemaV1 } from "@/props/schema";
import type { PropsDefinition } from "@/types";
import { forgeFrameError } from "../forgeframe-error";

/** Creates a string schema that is itself callable, as ArkType types are. */
function createCallableStringSchema(): StandardSchemaV1<unknown, string> &
	((value: unknown) => unknown) {
	return Object.assign((value: unknown) => value, {
		"~standard": {
			version: 1 as const,
			vendor: "callable-validator",
			validate: (value: unknown) =>
				typeof value === "string"
					? { value }
					: { issues: [{ message: "Expected string" }] },
		},
	});
}

afterEach(() => {
	clearComponents();
	document.body.innerHTML = "";
});

describe("Standard Schema interoperability", () => {
	it("should recognize callable schemas and reject plain functions", () => {
		expect(isStandardSchema(createCallableStringSchema())).toBe(true);
		expect(isStandardSchema(() => ({ value: "ok" }))).toBe(false);
	});

	it("should validate callable schemas as direct and wrapped prop definitions", () => {
		const schema = createCallableStringSchema();
		const direct: PropsDefinition<{ name: string }> = {
			name: schema,
		};
		const wrapped: PropsDefinition<{ name: string }> = {
			name: { schema },
		};

		for (const definitions of [direct, wrapped]) {
			expect(() => normalizeProps({ name: "ok" }, definitions)).not.toThrow();
			expect(() => normalizeProps({ name: 42 }, definitions)).toThrow(
				forgeFrameError(
					"VALIDATION",
					"Validation failed: name: Expected string",
				),
			);
			expect(() => normalizeProps({}, definitions)).toThrow(
				forgeFrameError("VALIDATION", "Validation failed: name"),
			);
		}
	});

	it("should reject invalid callable-schema props before rendering", async () => {
		const Component = create({
			tag: "callable-schema-render-admission",
			url: "https://host.example.com/widget",
			props: { name: createCallableStringSchema() },
		});
		const container = document.createElement("div");
		document.body.append(container);
		const instance = Component({ name: 42 });

		await expect(instance.render(container)).rejects.toThrow(
			forgeFrameError("VALIDATION", "Validation failed: name: Expected string"),
		);
		expect(container.querySelector("iframe")).toBeNull();
	});
});
