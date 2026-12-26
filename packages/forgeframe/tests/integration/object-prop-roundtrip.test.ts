import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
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
		tag: "object-prop-roundtrip",
		url: "https://host.example.com/widget",
		props: definitions,
	});
	const instance = Component(input);
	const rendered = await harness.renderHost<D>(instance, definitions);
	return { instance, ...rendered };
}

describe("Ordinary object prop round trips", () => {
	it("omits roots whose JSON encoder returns undefined during bootstrap and updates", async () => {
		let calls = 0;
		class OmittedValue {
			[key: string]: unknown;
			toJSON() {
				calls++;
				return undefined;
			}
		}
		const definitions = {
			record: prop.any<Record<string, unknown>>().optional(),
		};
		const { instance, hostProps } = await renderWith(definitions, {
			record: new OmittedValue(),
		});
		expect(hostProps.record).toBeUndefined();
		expect(calls).toBe(1);
		await instance.updateProps({ record: { value: "visible" } });
		expect(hostProps.record).toEqual({ value: "visible" });
		await instance.updateProps({ record: new OmittedValue() });
		expect(hostProps.record).toBeUndefined();
		expect(Object.hasOwn(hostProps, "record")).toBe(false);
		expect(calls).toBe(2);
	});

	it.each([
		{
			__type__: "function",
			__id__: "ordinary-id",
			__name__: "ordinary-name",
		},
		{
			__forgeframe_wire_type__: "date",
			__forgeframe_wire_value__: "2026-01-01T00:00:00.000Z",
		},
	])(
		"preserves ordinary marker records when JSON drops symbol metadata: %j",
		async (expected) => {
			const definitions = {
				record: prop.any<Record<string, unknown>>(),
			};
			const record = { ...expected, metadata: Symbol("local metadata") };
			const { instance, host, hostProps } = await renderWith(definitions, {
				record,
			});
			expect(hostProps.record).toEqual(expected);
			await instance.updateProps({ record: { nested: record } });
			expect(hostProps.record).toEqual({ nested: expected });
			await host.export({ record });
			expect(instance.exports).toEqual({ record: expected });
		},
	);

	it.each([
		{
			__type__: "function",
			__id__: "ordinary-id",
			__name__: "ordinary-name",
			optional: undefined,
		},
		{
			__forgeframe_wire_type__: "date",
			__forgeframe_wire_value__: null,
			optional: undefined,
		},
		{
			__forgeframe_wire_type__: "record",
			__forgeframe_wire_value__: {
				__type__: "function",
				__id__: "nested-id",
				__name__: "nested-name",
			},
		},
		{
			__type__: "function",
			__id__: "ordinary-record-id",
			__name__: "ordinary-record-name",
			kind: "ordinary user data",
		},
	])("preserves user fields on a marker-shaped object: %j", async (record) => {
		const definitions = {
			record: prop.any<Record<string, unknown>>(),
		};
		const { instance, host, hostProps } = await renderWith(definitions, {
			record,
		});
		expect(hostProps.record).toEqual(record);
		const updated = { ...record, kind: "updated user data" };
		await instance.updateProps({ record: updated });
		expect(hostProps.record).toEqual(updated);
		await instance.updateProps({
			record: { nested: record, records: [record] },
		});
		expect(hostProps.record).toEqual({ nested: record, records: [record] });
		await host.export({ record });
		expect(instance.exports).toEqual({ record });
	});
	it.each([
		[
			"native",
			(text: string): object => {
				// The ES2022 typings predate JSON.rawJSON, so it may be missing.
				const json: Pick<JSON, "parse"> & {
					rawJSON?: (text: string) => object;
				} = JSON;
				const { rawJSON } = json;
				if (typeof rawJSON !== "function") {
					throw new Error("The test runtime must support native raw JSON");
				}
				return rawJSON(text);
			},
		],
		[
			"foreign",
			(text: string): object =>
				runInNewContext(`JSON.rawJSON(${JSON.stringify(text)})`),
		],
	])(
		"escapes records whose marker fields are %s raw JSON through bootstrap, updates and exports",
		async (_realm, raw) => {
			const definitions = { record: prop.any<Record<string, unknown>>() };
			const records = () => ({
				callback: {
					__type__: raw('"function"'),
					__id__: "ordinary-id",
					__name__: "ordinary-name",
				},
				date: {
					__forgeframe_wire_type__: raw('"date"'),
					__forgeframe_wire_value__: "2026-01-01T00:00:00.000Z",
				},
				escaped: {
					__forgeframe_wire_type__: raw('"record"'),
					__forgeframe_wire_value__: { kept: true },
				},
			});
			const expected = {
				callback: {
					__type__: "function",
					__id__: "ordinary-id",
					__name__: "ordinary-name",
				},
				date: {
					__forgeframe_wire_type__: "date",
					__forgeframe_wire_value__: "2026-01-01T00:00:00.000Z",
				},
				escaped: {
					__forgeframe_wire_type__: "record",
					__forgeframe_wire_value__: { kept: true },
				},
			};
			const { instance, host, hostProps } = await renderWith(definitions, {
				record: records(),
			});
			expect(hostProps.record).toEqual(expected);
			await instance.updateProps({ record: { nested: records() } });
			expect(hostProps.record).toEqual({ nested: expected });
			await host.export({ record: records() });
			expect(instance.exports).toEqual({ record: expected });
		},
	);

	describe.each(["root", "object", "array"])("shape=%s", (shape) => {
		it.each(["convert", "omit"])(
			"escapes a record after custom encoders %s its marker shape",
			async (kind) => {
				let encoderCalls = 0;
				const expected = {
					__type__: "function",
					__id__: "ordinary",
					__name__: "ordinary",
				};
				class EncodedLeaf {
					toJSON() {
						encoderCalls++;
						return kind === "convert" ? "function" : undefined;
					}
				}
				const makeRecord = () =>
					kind === "convert"
						? { ...expected, __type__: new EncodedLeaf() }
						: { ...expected, extra: new EncodedLeaf() };
				const wrap = (record: unknown) => {
					if (shape === "array") return { items: [record] };
					if (shape === "object") return { nested: record };
					return record;
				};
				const definitions = {
					record: prop.any<Record<string, unknown>>(),
				};
				const { instance, hostProps } = await renderWith(definitions, {
					record: wrap(makeRecord()) as Record<string, unknown>,
				});
				expect(hostProps.record).toEqual(wrap(expected));
				expect(encoderCalls).toBe(1);
				await instance.updateProps({
					record: wrap(makeRecord()) as Record<string, unknown>,
				});
				expect(hostProps.record).toEqual(wrap(expected));
				expect(encoderCalls).toBe(2);
			},
		);
	});
});

describe("JSON encoder conversion", () => {
	class Session {
		constructor(
			readonly userId: string,
			readonly refreshToken: string,
		) {}
		toJSON(key: string) {
			keys.push(key);
			return { userId: this.userId };
		}
	}
	const keys: string[] = [];

	it("delivers only toJSON() output for class instances in props at bootstrap and update", async () => {
		keys.length = 0;
		const definitions = {
			session: prop.any(),
			nested: prop.any(),
		};
		const { instance, hostProps } = await renderWith(definitions, {
			session: new Session("user-1", "secret-1"),
			nested: { session: new Session("user-2", "secret-2") },
		});

		expect(hostProps.session).toEqual({ userId: "user-1" });
		expect(hostProps.nested).toEqual({ session: { userId: "user-2" } });
		expect(keys).toEqual(["", "session"]);

		await instance.updateProps({
			session: new Session("user-3", "secret-3"),
		});
		expect(hostProps.session).toEqual({ userId: "user-3" });
		expect(JSON.stringify(hostProps)).not.toContain("secret");
	});

	it("converts URLs and boxed primitives in JSON props as native JSON does", async () => {
		const definitions = {
			link: prop.any(),
			values: prop.any(),
		};
		const { hostProps } = await renderWith(definitions, {
			link: new URL("https://example.com/path?q=1"),
			values: {
				text: new String("ab"),
				count: new Number(2),
				flag: new Boolean(false),
				items: [new String("c")],
			},
		});

		expect(hostProps.link).toBe("https://example.com/path?q=1");
		expect(hostProps.values).toEqual({
			text: "ab",
			count: 2,
			flag: false,
			items: ["c"],
		});
	});

	it("encodes ordinary records without unrelated primitive coercion", async () => {
		const definitions = { payload: prop.any<Record<string, unknown>>() };
		const records = (label: string) => ({
			records: [
				{ id: 1, label },
				{ id: 2, label: `${label} again` },
			],
		});
		const { instance, hostProps } = await renderWith(definitions, {
			payload: records("initial"),
		});
		expect(hostProps.payload).toEqual(records("initial"));

		const probes = [
			vi.spyOn(Number.prototype, "valueOf"),
			vi.spyOn(String.prototype, "valueOf"),
			vi.spyOn(Boolean.prototype, "valueOf"),
			vi.spyOn(BigInt.prototype, "valueOf"),
		];
		await instance.updateProps({ payload: records("updated") });
		for (const probe of probes) expect(probe).not.toHaveBeenCalled();
		expect(hostProps.payload).toEqual(records("updated"));
	});

	it("keeps encoder receivers and reads encoded accessors and Dates once at bootstrap and update", async () => {
		const date = new Date("2026-01-02T03:04:05.678Z");
		const dateEncoder = vi.spyOn(date, "toJSON");
		let reads = 0;
		let encodings = 0;
		class CustomValue {
			#label: string;
			constructor(label: string) {
				this.#label = label;
			}
			toJSON() {
				encodings++;
				const items: unknown[] = [];
				Object.defineProperty(items, "0", {
					enumerable: true,
					get() {
						reads++;
						return date;
					},
				});
				Object.freeze(items);
				const symbol = Object(Symbol("boxed"));
				Object.defineProperty(symbol, "date", {
					enumerable: true,
					value: date,
				});
				const label = this.#label;
				return {
					label,
					items,
					pair: { toJSON: () => [label, () => label] },
					callback: () => label,
					number: Object(7),
					string: Object("boxed"),
					boolean: Object(false),
					symbol,
				};
			}
		}
		const definitions = { custom: prop.any() };
		const delivered = (label: string) => ({
			label,
			items: [date],
			pair: [label, expect.any(Function)],
			callback: expect.any(Function),
			number: 7,
			string: "boxed",
			boolean: false,
			symbol: { date },
		});
		const { instance, hostProps } = await renderWith(definitions, {
			custom: new CustomValue("initial"),
		});
		const custom = () =>
			hostProps.custom as {
				callback: () => Promise<string>;
				pair: [string, () => Promise<string>];
			};
		expect(hostProps.custom).toEqual(delivered("initial"));
		expect(reads).toBe(1);
		expect(encodings).toBe(1);
		expect(dateEncoder).toHaveBeenCalledTimes(2);
		await expect(custom().callback()).resolves.toBe("initial");
		await expect(custom().pair[1]()).resolves.toBe("initial");

		await instance.updateProps({ custom: new CustomValue("updated") });
		expect(hostProps.custom).toEqual(delivered("updated"));
		expect(reads).toBe(2);
		expect(encodings).toBe(2);
		expect(dateEncoder).toHaveBeenCalledTimes(4);
		await expect(custom().callback()).resolves.toBe("updated");
		await expect(custom().pair[1]()).resolves.toBe("updated");
	});

	it("rejects cyclic encoder results and boxed BigInts while host props stay unchanged", async () => {
		const definitions = { payload: prop.any() };
		const { instance, hostProps } = await renderWith(definitions, {
			payload: { stage: "initial" },
		});
		const cyclic: Record<string, unknown> = {};
		cyclic.self = cyclic;
		class CyclicValue {
			toJSON() {
				return cyclic;
			}
		}

		await expect(
			instance.updateProps({ payload: { custom: new CyclicValue() } }),
		).rejects.toThrow(
			forgeFrameError("VALIDATION", "Circular reference detected"),
		);
		const boxed = await instance
			.updateProps({ payload: { custom: Object(1n) } })
			.catch((error: unknown) => error);
		expect(boxed).toEqual(forgeFrameError("VALIDATION"));
		expect((boxed as Error).cause).toBeInstanceOf(TypeError);
		expect(hostProps.payload).toEqual({ stage: "initial" });
		await instance.updateProps({ payload: { stage: "recovered" } });
		expect(hostProps.payload).toEqual({ stage: "recovered" });
	});

	it.each([
		{ label: "a BigInt", payload: () => ({ amount: 1n }), cause: TypeError },
		{
			label: "a cycle",
			payload: () => {
				const cyclic: Record<string, unknown> = {};
				cyclic.self = cyclic;
				return cyclic;
			},
			cause: undefined,
		},
	])(
		"rejects a first render holding $label with VALIDATION, not INIT_TIMEOUT",
		async ({ payload, cause }) => {
			const harness = createIframeIntegrationHarness();
			const container = document.createElement("div");
			document.body.append(container);
			const definitions = { payload: prop.any() };
			const Component = create({
				tag: "unsendable-first-render",
				url: "https://host.example.com/widget",
				props: definitions,
				initTimeout: 60_000,
			});
			const instance = Component({ payload: payload() });
			const rendering = instance
				.render(container)
				.catch((error: unknown) => error);
			const iframe = await harness.waitForIframe(container);
			harness.attachHostToIframe(iframe);
			const host = harness.bootstrapHost(definitions);
			const hostReady = host?.ready.catch((error: unknown) => error);

			const failure = await rendering;
			expect(failure).toEqual(forgeFrameError("VALIDATION"));
			if (cause) expect((failure as Error).cause).toBeInstanceOf(cause);
			await expect(hostReady).resolves.toEqual(forgeFrameError("VALIDATION"));
			expect(Component.instances).toHaveLength(0);
		},
	);

	it("delivers a boxed primitive whose prototype was removed as an ordinary record", async () => {
		// Native JSON would unbox it to 9; the bridge treats null-prototype
		// objects as records and sends their own fields.
		const boxed = (label: string) => {
			const value = Object(9);
			Object.setPrototypeOf(value, null);
			value.label = label;
			return value;
		};
		const definitions = { payload: prop.any() };
		const { instance, hostProps } = await renderWith(definitions, {
			payload: { boxed: boxed("initial") },
		});
		expect(hostProps.payload).toEqual({ boxed: { label: "initial" } });
		await instance.updateProps({ payload: { boxed: boxed("updated") } });
		expect(hostProps.payload).toEqual({ boxed: { label: "updated" } });
	});

	it("delivers only toJSON() output for class instances in host exports", async () => {
		const harness = createIframeIntegrationHarness();
		const Component = create({
			tag: "tojson-host-export",
			url: "https://host.example.com/widget",
		});
		const instance = Component();
		const { host } = await harness.renderHost(instance);

		await harness.withHostGlobalsAsync(() =>
			host.export({ session: new Session("user-4", "secret-4") }),
		);
		expect(instance.exports).toEqual({ session: { userId: "user-4" } });
	});
});
