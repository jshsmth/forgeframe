/**
 * Integration tests for values that JSON would change without a warning. Each
 * one rejects with `VALIDATION` and its path, in props and exports, before it
 * leaves the window.
 */
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { create, prop } from "@/index";
import { forgeFrameError } from "../forgeframe-error";
import { createIframeIntegrationHarness } from "./helpers";

const HOST_URL = "https://host.example.com/widget";
const definitions = { payload: prop.any<unknown>() };

/** A value from another window's realm. */
const foreign = (code: string): unknown => runInNewContext(code);

const REJECTED: [name: string, create: () => unknown][] = [
	["Map", () => new Map([["a", 1]])],
	["Map", () => foreign("new Map([['a', 1]])")],
	["Map", () => new (class Cache extends Map {})()],
	["Set", () => new Set([1])],
	["Set", () => foreign("new Set([1])")],
	["WeakMap", () => new WeakMap()],
	["WeakSet", () => foreign("new WeakSet()")],
	["WeakRef", () => new WeakRef({})],
	["RegExp", () => /a/],
	["RegExp", () => foreign("/a/")],
	["Error", () => new TypeError("failed")],
	["Error", () => foreign("new RangeError('failed')")],
	["DOMException", () => new DOMException("failed", "AbortError")],
	["Promise", () => Promise.resolve(1)],
	["Promise", () => foreign("Promise.resolve(1)")],
	["Blob", () => new Blob(["a"])],
	["File", () => new File(["a"], "a.txt")],
	["FormData", () => new FormData()],
	["URLSearchParams", () => new URLSearchParams("a=1")],
	["Headers", () => new Headers({ a: "1" })],
	["Request", () => new Request("https://example.com/")],
	["Response", () => new Response("a")],
	["ReadableStream", () => new ReadableStream()],
	["ArrayBuffer", () => new ArrayBuffer(4)],
	["SharedArrayBuffer", () => new SharedArrayBuffer(4)],
	["Uint8Array", () => new Uint8Array([1, 2])],
	["Float64Array", () => foreign("new Float64Array([1, 2])")],
	["DataView", () => new DataView(new ArrayBuffer(4))],
	["DOM node", () => document.createElement("div")],
	["DOM node", () => document.createTextNode("a")],
	["symbol", () => Symbol("a")],
	["NaN", () => Number.NaN],
	["Infinity", () => Number.POSITIVE_INFINITY],
	["-Infinity", () => Number.NEGATIVE_INFINITY],
	["NaN", () => Object(Number.NaN)],
	["Infinity", () => ({ toJSON: () => Number.POSITIVE_INFINITY })],
	["Map", () => ({ toJSON: () => new Map() })],
];

async function renderPayload(payload: unknown) {
	const harness = createIframeIntegrationHarness();
	const Component = create({
		tag: "rejected-values",
		url: HOST_URL,
		props: definitions,
	});
	const instance = Component({ payload });
	const rendered = await harness.renderHost(instance, definitions);
	return { instance, ...rendered };
}

describe("values that cannot cross", () => {
	it.each(REJECTED)("rejects a %s in props and exports", async (name, make) => {
		const { instance, host, hostProps } = await renderPayload("initial");
		const nested = () => ({ list: [{ ok: true }, { value: make() }] });
		for (const [value, path] of [
			[make(), "payload"],
			[nested(), "payload.list.1.value"],
		] as const) {
			const failure = await instance
				.updateProps({ payload: value })
				.catch((error: unknown) => error);
			expect(failure).toEqual(
				forgeFrameError("VALIDATION", `Cannot send a value at ${path}: `),
			);
			expect((failure as Error).message).toContain(name);
			expect(hostProps.payload).toBe("initial");
		}
		await expect(host.export(nested())).rejects.toThrow(
			forgeFrameError("VALIDATION", "Cannot send a value at list.1.value: "),
		);
		expect(instance.exports).toBeUndefined();
		// The rejected values left nothing behind.
		await instance.updateProps({ payload: "recovered" });
		expect(hostProps.payload).toBe("recovered");
	});

	it("rejects the first render before a frame exists, so nothing reaches the URL", async () => {
		createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const instance = create({
			tag: "rejected-first-render",
			url: HOST_URL,
			props: { filters: { schema: prop.any(), queryParam: true } },
		})({ filters: { tags: new Set(["a"]) } });
		await expect(instance.render(container)).rejects.toThrow(
			forgeFrameError("VALIDATION", "Cannot send a value at filters.tags: Set"),
		);
		expect(container.querySelector("iframe")).toBeNull();
	});

	it("accepts any value in a prop that never leaves the consumer", async () => {
		const harness = createIframeIntegrationHarness();
		const local = {
			cache: { schema: prop.any(), sendToHost: false as const },
		};
		const instance = create({
			tag: "rejected-values-local",
			url: HOST_URL,
			props: local,
		})({ cache: new Map() });
		const { hostProps } = await harness.renderHost(instance, local);
		expect(hostProps).toEqual({});
	});

	it("keeps what crosses on purpose", async () => {
		class Point {
			x = 1;
			#secret = 2;
			get sum() {
				return this.x + this.#secret;
			}
		}
		const { hostProps } = await renderPayload({
			omitted: undefined,
			url: new URL("https://example.com/a"),
			point: new Point(),
			negativeZero: -0,
			invalidDate: new Date(Number.NaN),
			[Symbol("ignored")]: 1,
			tagged: { [Symbol.toStringTag]: "Map", kept: true },
			encoded: { toJSON: () => ({ at: new Date(0) }) },
		});
		expect(hostProps.payload).toEqual({
			url: "https://example.com/a",
			point: { x: 1 },
			negativeZero: 0,
			invalidDate: new Date(Number.NaN),
			tagged: { kept: true },
			encoded: { at: new Date(0) },
		});
		expect(Object.keys(hostProps.payload as object)).not.toContain("omitted");
	});
});

describe("the reserved marker field", () => {
	const MARKER = "__forgeframe_wire_type__";

	it.each([
		["a known type", { [MARKER]: "date", __forgeframe_wire_value__: "2026" }],
		["the function type", { [MARKER]: "function", id: "a", name: "b" }],
		["an unknown type", { [MARKER]: "bigint", value: "1" }],
		["extra fields", { [MARKER]: "record", other: 1, more: [1] }],
		["a type that is not a string", { [MARKER]: 1 }],
		["only the field", { [MARKER]: null }],
		[
			"the 2.x function marker",
			{ __type__: "function", __id__: "a", __name__: "b" },
		],
	])("delivers user data with %s unchanged", async (_label, record) => {
		const nested = { record, list: [record, { record }] };
		const { instance, host, hostProps } = await renderPayload(nested);
		expect(hostProps.payload).toEqual(nested);
		await instance.updateProps({ payload: record });
		expect(hostProps.payload).toEqual(record);
		await host.export(nested);
		expect(instance.exports).toEqual(nested);
	});

	it("does not run a callback named by a forged marker", async () => {
		const callback = vi.fn();
		const { hostProps } = await renderPayload({
			callback,
			forged: { [MARKER]: "function", id: "1", name: "callback" },
		});
		expect(hostProps.payload).toEqual({
			callback: expect.any(Function),
			forged: { [MARKER]: "function", id: "1", name: "callback" },
		});
	});
});
