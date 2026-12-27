/**
 * Contract tests for third-party Standard Schema interoperability.
 *
 * Covers Zod and Valibot compatibility, typed output, and nested issue paths.
 */

import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
	isStandardSchema,
	type StandardSchemaV1,
	validateWithSchema,
} from "@/props/schema";
import { forgeFrameError } from "../forgeframe-error";

describe("schema contracts with real schema libraries", () => {
	const contracts: ReadonlyArray<{
		name: string;
		schema: StandardSchemaV1<
			unknown,
			{ users: ReadonlyArray<{ email: string }> }
		>;
	}> = [
		{
			name: "zod",
			schema: z.object({
				users: z.array(z.object({ email: z.string().email() })),
			}),
		},
		{
			name: "valibot",
			schema: v.object({
				users: v.array(v.object({ email: v.pipe(v.string(), v.email()) })),
			}),
		},
	];

	describe.each(contracts)("$name", ({ schema }) => {
		it("should be recognized by isStandardSchema", () => {
			expect(isStandardSchema(schema)).toBe(true);
		});

		it("should validate valid data", () => {
			const result = validateWithSchema(
				schema,
				{ users: [{ email: "user@example.com" }] },
				"payload",
			);

			expect(result.users[0]?.email).toBe("user@example.com");
		});

		it("should preserve nested error paths with array indexes", () => {
			expect(() =>
				validateWithSchema(
					schema,
					{ users: [{ email: "not-an-email" }] },
					"payload",
				),
			).toThrow(
				forgeFrameError(
					"VALIDATION",
					"Validation failed: payload.users.0.email",
				),
			);
		});
	});
});
