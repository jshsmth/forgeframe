/**
 * Containers around schemas that another copy of ForgeFrame made, such as the
 * classic script on a page that also imports the module.
 */
import { describe, expect, it, vi } from "vitest";
import { getFunctionChecks, getNestedSchema } from "@/props/function-checks";
import { type PropSchema, prop } from "@/props/prop";

describe("schemas from another copy of ForgeFrame", () => {
	it("keeps the call checks of a function in every container", async () => {
		vi.resetModules();
		const other = (await import("@/props/prop")).prop;
		const callback = other.function({ args: [other.string()] });
		const foreign = callback as unknown as PropSchema<unknown>;

		for (const [container, key] of [
			[prop.object({ onPay: foreign }), "onPay"],
			[prop.array(foreign), "0"],
			[prop.tuple(foreign), "0"],
			[prop.record(foreign), "onPay"],
		] as const)
			expect(getFunctionChecks(getNestedSchema(container, key))).toBe(
				callback._functionChecks,
			);
	});
});
