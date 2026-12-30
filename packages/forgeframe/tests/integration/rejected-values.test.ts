/**
 * Integration tests for values that JSON would change without a warning. Each
 * one rejects with `VALIDATION` and its path, in props and exports, before it
 * leaves the window.
 */
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { create, prop } from "@/index";
import { propsToRequestParams } from "@/props/normalize";
import { forgeFrameError } from "../forgeframe-error";
import { createIframeIntegrationHarness, frameWindow } from "./helpers";

const HOST_URL = "https://host.example.com/widget";
const definitions = { payload: prop.any<unknown>() };

/** A value from another window's realm. */
const foreign = (code: string): unknown => runInNewContext(code);

/** Node.js before 26 calls a MessagePort an `EventTarget`; browsers do not. */
const MESSAGE_PORT_NAME = Object.prototype.toString
	.call(new MessageChannel().port1)
	.slice(8, -1);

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
	["BigInt", () => 1n],
	["BigInt", () => ({ toJSON: () => 1n })],
	["BigInt", () => Object(1n)],
	["BigInt", () => foreign("Object(1n)")],
	["BigInt", () => ({ toJSON: () => Object(1n) })],
	["Window", frameWindow],
	["another site's window", crossOriginWindow],
	["another site's window", () => ({ toJSON: crossOriginWindow })],
	["DOM node", () => document.createElement("div")],
	["DOM node", () => document.createTextNode("a")],
	["symbol", () => Symbol("a")],
	["NaN", () => Number.NaN],
	["Infinity", () => Number.POSITIVE_INFINITY],
	["-Infinity", () => Number.NEGATIVE_INFINITY],
	["NaN", () => Object(Number.NaN)],
	["Infinity", () => ({ toJSON: () => Number.POSITIVE_INFINITY })],
	["Map", () => ({ toJSON: () => new Map() })],
	// Any other object whose data JSON cannot see, whatever its type is called.
	["AbortSignal", () => new AbortController().signal],
	["AbortController", () => new AbortController()],
	[MESSAGE_PORT_NAME, () => new MessageChannel().port1],
	["FileList", () => fileInput().files],
	["Map Iterator", () => new Map([["a", 1]]).values()],
	["Set Iterator", () => foreign("new Set([1]).keys()")],
	["Generator", () => foreign("(function* () { yield 1; })()")],
	["AsyncGenerator", () => foreign("(async function* () { yield 1; })()")],
	["Intl.NumberFormat", () => new Intl.NumberFormat("en")],
	["Symbol", () => Object(Symbol("a"))],
	["Money", () => new Money(5)],
];

/** Like another site's window or location, which refuses almost every read. */
function crossOriginWindow(): object {
	const refuse = (): never => {
		throw new DOMException("Blocked a frame", "SecurityError");
	};
	return new Proxy(Object.create(null), {
		get: (_target, key) => (typeof key === "symbol" ? undefined : refuse()),
		has: (_target, key) => typeof key === "symbol" || refuse(),
		getOwnPropertyDescriptor: refuse,
		ownKeys: () => [],
	});
}

function fileInput(): HTMLInputElement {
	const input = document.createElement("input");
	input.type = "file";
	return input;
}

/** A class that names itself but keeps its data private. */
class Money {
	#amount: number;
	constructor(amount: number) {
		this.#amount = amount;
	}
	get [Symbol.toStringTag]() {
		return "Money";
	}
	get amount() {
		return this.#amount;
	}
}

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

	it("rejects a boxed BigInt in the first render before a frame exists", async () => {
		createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const instance = create({
			tag: "rejected-boxed-bigint",
			url: HOST_URL,
			props: definitions,
		})({ payload: { total: Object(1n) } });
		await expect(instance.render(container)).rejects.toMatchObject({
			code: "VALIDATION",
			message: expect.stringContaining("at payload.total: BigInt"),
			cause: expect.any(TypeError),
		});
		expect(container.querySelector("iframe")).toBeNull();
	});

	it.each([
		["object", prop.object({ name: prop.string().optional() })],
		["record", prop.record(prop.any())],
		["union", prop.union(prop.string(), prop.record(prop.any()))],
	])(
		"refuses another site's window where a schema expects a(n) %s",
		async (_kind, schema) => {
			const local = { payload: prop.object({ inner: schema.optional() }) };
			const harness = createIframeIntegrationHarness();
			const instance = create({
				tag: "rejected-window-schema",
				url: HOST_URL,
				props: local,
			})({ payload: {} });
			const { hostProps } = await harness.renderHost(instance, local);
			await expect(
				instance.updateProps({
					payload: { inner: crossOriginWindow() as never },
				}),
			).rejects.toThrow(forgeFrameError("VALIDATION", "payload.inner"));
			expect(hostProps.payload).toEqual({});
		},
	);

	it("does not mistake an object with a window field for a window", async () => {
		const cycle: Record<string, unknown> = {};
		cycle.window = cycle;
		const encoded: Record<string, unknown> = { toJSON: () => "encoded" };
		encoded.window = encoded;
		const hidden = Object.defineProperty({ kept: true }, "window", {
			get() {
				throw new Error("not readable");
			},
		});
		const { instance, hostProps } = await renderPayload({ encoded, hidden });
		expect(hostProps.payload).toEqual({
			encoded: "encoded",
			hidden: { kept: true },
		});
		await expect(instance.updateProps({ payload: cycle })).rejects.toThrow(
			forgeFrameError("VALIDATION", "Circular reference detected at payload"),
		);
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
			empty: { list: [], foreign: foreign("[]"), record: Object.create(null) },
			boxed: [Object(""), Object(0), Object(false), foreign("Object('')")],
			unnamed: new (class Hidden {
				#secret = 1;
				read() {
					return this.#secret;
				}
			})(),
			named: Object.assign(new Money(1), { currency: "AUD" }),
		});
		expect(hostProps.payload).toEqual({
			url: "https://example.com/a",
			point: { x: 1 },
			negativeZero: 0,
			invalidDate: new Date(Number.NaN),
			tagged: { kept: true },
			encoded: { at: new Date(0) },
			empty: { list: [], foreign: [], record: {} },
			boxed: ["", 0, false, ""],
			unnamed: {},
			named: { currency: "AUD" },
		});
		expect(Object.keys(hostProps.payload as object)).not.toContain("omitted");
	});
});

describe("browser objects whose fields JSON sees", () => {
	const element = document.createElement("div");
	const filled = document.createElement("div");
	filled.dataset.plan = "pro";
	filled.className = "active";
	sessionStorage.setItem("cart", "1");
	const stored = { ...sessionStorage };

	// Rejecting only the empty one would fail for the first element without data.
	it.each([
		["filled dataset", filled.dataset, { plan: "pro" }],
		["empty dataset", element.dataset, {}],
		["filled classList", filled.classList, { 0: "active" }],
		["empty classList", element.classList, {}],
		["filled storage", sessionStorage, stored],
		["empty storage", localStorage, {}],
	])("delivers a %s", async (_label, value, expected) => {
		const { hostProps } = await renderPayload({ value });
		expect(hostProps.payload).toEqual({ value: expected });
	});
});

describe("a page that replaces Date.prototype.toJSON", () => {
	it("still sends the exact time in props, exports, arguments and results", async () => {
		const at = new Date("2026-01-02T03:04:05.678Z");
		vi.spyOn(Date.prototype, "toJSON").mockReturnValue("02/01/2026 local");
		const echo = vi.fn((value: Date) => value);
		const { instance, host, hostProps } = await renderPayload({ at, echo });
		const payload = hostProps.payload as { at: Date; echo: typeof echo };
		expect(payload.at).toEqual(at);
		await expect(payload.echo(at)).resolves.toEqual(at);
		expect(echo).toHaveBeenCalledWith(at);
		await host.export({ at });
		expect(instance.exports).toEqual({ at });
	});

	it.each(["queryParam", "bodyParam"] as const)(
		"still sends the exact time in a %s",
		(option) => {
			const at = new Date("2026-01-02T03:04:05.678Z");
			const invalid = new Date(Number.NaN);
			vi.spyOn(Date.prototype, "toJSON").mockReturnValue("02/01/2026 local");
			const parameter = { schema: prop.any(), [option]: true };
			const params = propsToRequestParams(
				{ at, invalid, nested: { list: [at], invalid, at: "text" } },
				{ at: parameter, invalid: parameter, nested: parameter },
				"https://host.example.com",
				option,
			);
			expect(Object.fromEntries(params)).toEqual({
				at: at.toISOString(),
				nested: JSON.stringify({
					list: [at.toISOString()],
					invalid: null,
					at: "text",
				}),
			});
		},
	);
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
