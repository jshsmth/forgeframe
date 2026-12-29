import { describe, expect, it } from "vitest";
import { create, prop } from "@/index";
import type { InferPropsInput } from "@/types";
import type {
	CheckedPropsDefinition,
	InferablePropsDefinition,
} from "@/types/runtime";
import { forgeFrameError } from "../forgeframe-error";
import { createIframeIntegrationHarness } from "./helpers";

/** Renders `input` and starts a host from the same definitions. */
async function renderWith<const D extends InferablePropsDefinition>(
	definitions: D & CheckedPropsDefinition<D>,
	input: InferPropsInput<D>,
) {
	const harness = createIframeIntegrationHarness();
	const Component = create<D>({
		tag: "array-prop-transport",
		url: "https://host.example.com/widget",
		props: definitions,
	});
	const instance = Component(input);
	const rendered = await harness.renderHost<D>(instance, definitions);
	return { instance, ...rendered };
}

describe("Array prop transport", () => {
	it("ignores arrays in JSON fields discarded by the prototype-safety filter", async () => {
		const definitions = { record: prop.any<Record<string, unknown>>() };
		const { instance, hostProps } = await renderWith(definitions, {
			record: { safe: "initial", ["__proto__"]: [undefined] },
		});
		expect(hostProps.record).toEqual({ safe: "initial" });
		await instance.updateProps({
			record: { safe: "updated", ["__proto__"]: [undefined] },
		});
		expect(hostProps.record).toEqual({ safe: "updated" });
	});

	it.each(["original", "redirected"])(
		"uses the verified host delivery policy for %s-only arrays after a redirect",
		async (allowedOrigin) => {
			const original = "https://host.example.com";
			const redirected = "https://redirected.example.com";
			const harness = createIframeIntegrationHarness({
				hostUrl: `${redirected}/widget`,
			});
			const definitions = {
				visible: prop.string(),
				restricted: {
					schema: prop.array(prop.string().optional()),
					deliverTo: [allowedOrigin === "original" ? original : redirected],
				},
			};
			const Component = create({
				tag: "redirect-array-transport",
				url: `${original}/redirect`,
				hostOrigins: [original, redirected],
				props: definitions,
			});
			const instance = Component({
				visible: "initial",
				restricted: ["initial"],
			});
			const { hostProps } = await harness.renderHost(instance, definitions);
			const update = instance.updateProps({
				visible: "updated",
				restricted: [undefined],
			});
			if (allowedOrigin === "original") {
				await expect(update).resolves.toBeUndefined();
				expect(hostProps.visible).toBe("updated");
				expect(hostProps).not.toHaveProperty("restricted");
			} else {
				await expect(update).rejects.toThrow(
					forgeFrameError(
						"VALIDATION",
						"Cannot serialize undefined array entry",
					),
				);
				expect(hostProps.visible).toBe("initial");
				// A follow-up unrelated patch proves the rejected candidate did not commit.
				await instance.updateProps({ visible: "recovered" });
				expect(hostProps.restricted).toEqual(["initial"]);
				expect(hostProps.visible).toBe("recovered");
			}
		},
	);

	it.each(["render", "update"])(
		"ignores an array's toJSON() and checks its entries before %s admission",
		async (action) => {
			const harness = createIframeIntegrationHarness();
			const container = document.createElement("div");
			document.body.append(container);
			let encoderCalls = 0;
			const encodedArray = (entries: (string | undefined)[]) =>
				Object.assign(entries, {
					toJSON: () => {
						encoderCalls++;
						return ["encoded"];
					},
				});
			const valid = () => ({ items: encodedArray(["initial"]) });
			const invalid = () => ({ items: encodedArray([undefined]) });
			const definitions = { record: prop.any<Record<string, unknown>>() };
			const Component = create({
				tag: "array-tojson-admission",
				url: "https://host.example.com/widget",
				props: definitions,
			});
			const instance = Component({
				record: action === "render" ? invalid() : valid(),
			});
			if (action === "render") {
				await expect(instance.render(container)).rejects.toThrow(
					forgeFrameError(
						"VALIDATION",
						"Cannot serialize undefined array entry",
					),
				);
				expect(container.children).toHaveLength(0);
				await instance.updateProps({ record: valid() });
			} else {
				await expect(
					instance.updateProps({ record: invalid() }),
				).rejects.toMatchObject({
					code: "VALIDATION",
					message: expect.stringContaining(
						"Cannot serialize undefined array entry",
					),
				});
				await instance.updateProps({});
			}
			const rendering = instance.render(container);
			const { hostProps } = await harness.bootstrapIframeHost(
				container,
				definitions,
			);
			await rendering;
			expect(hostProps.record).toEqual({ items: ["initial"] });
			expect(encoderCalls).toBe(0);
		},
	);

	it.each(["undefined", "hole"])(
		"rejects an %s array entry before opening the host and permits a corrected render",
		async (kind) => {
			const harness = createIframeIntegrationHarness();
			const container = document.createElement("div");
			document.body.append(container);
			const definitions = {
				items: prop.array(prop.string().optional()),
			};
			const Component = create({
				tag: "array-transport-admission",
				url: "https://host.example.com/widget",
				props: definitions,
				initTimeout: 100,
			});
			const instance = Component({
				items: kind === "hole" ? new Array<string | undefined>(1) : [undefined],
			});
			await expect(instance.render(container)).rejects.toThrow(
				forgeFrameError("VALIDATION", "Cannot serialize undefined array entry"),
			);
			expect(container.children).toHaveLength(0);
			await instance.updateProps({ items: ["corrected"] });
			const rendering = instance.render(container);
			const { hostProps } = await harness.bootstrapIframeHost(
				container,
				definitions,
			);
			await rendering;
			expect(hostProps.items).toEqual(["corrected"]);
		},
	);

	it("reports the exact path of a nested entry after walking its siblings", async () => {
		const definitions = { record: prop.any<Record<string, unknown>>() };
		const { instance } = await renderWith(definitions, { record: {} });
		const shared = ["shared"];
		await expect(
			instance.updateProps({
				record: {
					first: [["a"], { nested: ["b", shared] }, shared],
					encoded: { toJSON: () => "encoded" },
					date: new Date(0),
					second: [{ skipped: [] }, { rows: ["c", ["d"], undefined] }],
				},
			}),
		).rejects.toMatchObject({
			code: "VALIDATION",
			message: expect.stringContaining(
				'Cannot serialize undefined array entry at ["record","second","1","rows","2"]; use null with nullable() or an item default',
			),
		});
	});

	it("delivers nullable entries and item defaults after normalization", async () => {
		const definitions = {
			items: prop.array(prop.string().default("fallback")),
			nullable: prop.array(prop.string().nullable()),
		};
		const { instance, hostProps } = await renderWith(definitions, {
			items: [undefined],
			nullable: [null],
		});
		expect(hostProps.items).toEqual(["fallback"]);
		expect(hostProps.nullable).toEqual([null]);
		await instance.updateProps({
			items: ["updated", undefined],
			nullable: ["updated", null],
		});
		expect(hostProps.items).toEqual(["updated", "fallback"]);
		expect(hostProps.nullable).toEqual(["updated", null]);
	});

	it("allows undefined array entries in props excluded by delivery policy", async () => {
		const schema = prop.array(prop.string().optional()).optional();
		const definitions = {
			visible: prop.string(),
			local: { schema, sendToHost: false },
			sameOrigin: { schema, deliverTo: "same-origin" },
			restricted: { schema, deliverTo: ["https://other.example.com"] },
		};
		const { instance, hostProps } = await renderWith(definitions, {
			visible: "initial",
			local: [undefined],
			sameOrigin: [undefined],
			restricted: [undefined],
		});
		await instance.updateProps({
			visible: "updated",
			local: [undefined],
			sameOrigin: [undefined],
			restricted: [undefined],
		});
		expect(hostProps.visible).toBe("updated");
		expect(hostProps).not.toHaveProperty("local");
		expect(hostProps).not.toHaveProperty("sameOrigin");
		expect(hostProps).not.toHaveProperty("restricted");
	});

	it("applies a record's toJSON() before checking the arrays it returns", async () => {
		const definitions = { record: prop.any<Record<string, unknown>>() };
		const { instance, hostProps } = await renderWith(definitions, {
			record: { items: [undefined], toJSON: () => ({ items: ["encoded"] }) },
		});
		expect(hostProps.record).toEqual({ items: ["encoded"] });
		await expect(
			instance.updateProps({
				record: { toJSON: () => ({ items: [undefined] }) },
			}),
		).rejects.toMatchObject({
			code: "VALIDATION",
			message: expect.stringContaining(
				"Cannot serialize undefined array entry",
			),
		});
		expect(hostProps.record).toEqual({ items: ["encoded"] });
		await instance.updateProps({
			record: { toJSON: () => ({ items: ["recovered"] }) },
		});
		expect(hostProps.record).toEqual({ items: ["recovered"] });
	});

	it("rejects ordinary arrays before commitment despite a non-callable toJSON field", async () => {
		const definitions = { record: prop.any<Record<string, unknown>>() };
		const { instance, hostProps } = await renderWith(definitions, {
			record: { items: ["initial"] },
		});
		await expect(
			instance.updateProps({
				record: { items: [undefined], toJSON: "ordinary field" },
			}),
		).rejects.toThrow(
			forgeFrameError("VALIDATION", 'at ["record","items","0"]'),
		);
		await instance.updateProps({});
		expect(hostProps.record).toEqual({ items: ["initial"] });
	});

	it("reads a computed toJSON once, at delivery rather than admission", async () => {
		let reads = 0;
		const record = Object.defineProperty({ items: [undefined] }, "toJSON", {
			get: () => {
				reads++;
				return () => ({ items: ["encoded"] });
			},
		});
		const definitions = { record: prop.any<Record<string, unknown>>() };
		const { hostProps } = await renderWith(definitions, { record });
		expect(hostProps.record).toEqual({ items: ["encoded"] });
		expect(reads).toBe(1);
	});

	it("checks setter-only toJSON fields before committing updates", async () => {
		const definitions = { record: prop.any<Record<string, unknown>>() };
		const { instance, hostProps } = await renderWith(definitions, {
			record: { items: ["initial"] },
		});
		const record = Object.defineProperty({ items: [undefined] }, "toJSON", {
			set: () => {
				throw new Error("unexpected setter");
			},
		});
		await expect(instance.updateProps({ record })).rejects.toThrow(
			forgeFrameError("VALIDATION", 'at ["record","items","0"]'),
		);
		await instance.updateProps({});
		expect(hostProps.record).toEqual({ items: ["initial"] });
	});
});
