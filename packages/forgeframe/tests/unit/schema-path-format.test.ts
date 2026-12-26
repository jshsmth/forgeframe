/**
 * Formatting tests for schema issue paths in `validateWithSchema`.
 *
 * Covers mixed key/index path rendering and resilience to malformed path segment payloads.
 */
import { describe, expect, it } from "vitest";
import { type StandardSchemaV1, validateWithSchema } from "@/props/schema";
import { forgeFrameError } from "../forgeframe-error";

describe("validateWithSchema path formatting", () => {
	it("should format mixed key/index path segments", () => {
		const schema: StandardSchemaV1 = {
			"~standard": {
				version: 1,
				vendor: "test",
				validate: () => ({
					// @ts-expect-error the spec requires a key; the formatter tolerates others
					issues: [
						{
							message: "Invalid email",
							path: ["users", { index: 1 }, { key: "email" }],
						},
					],
				}),
			},
		};

		expect(() => validateWithSchema(schema, {}, "payload")).toThrow(
			forgeFrameError(
				"VALIDATION",
				"Validation failed: payload.users.1.email: Invalid email",
			),
		);
	});

	it("should not crash on malformed path segments", () => {
		const schema: StandardSchemaV1 = {
			"~standard": {
				version: 1,
				vendor: "test",
				validate: () => ({
					// @ts-expect-error the spec requires a key; the formatter tolerates others
					issues: [
						{
							message: "Invalid value",
							path: [{ key: "users" }, { index: 1 }, { invalid: true }],
						},
					],
				}),
			},
		};

		expect(() => validateWithSchema(schema, {}, "payload")).toThrow(
			forgeFrameError(
				"VALIDATION",
				"Validation failed: payload.users.1.[object Object]: Invalid value",
			),
		);
	});
});
