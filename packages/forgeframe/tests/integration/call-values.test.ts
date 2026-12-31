/**
 * Integration tests for the values a call carries: arguments and results of
 * callback props and exported methods, checked and unchecked, follow the same
 * rules as props.
 */
import * as React from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { create, prop } from "@/index";
import { forgeFrameError } from "../forgeframe-error";
import { createIframeIntegrationHarness, frameWindow } from "./helpers";

type Call = (...args: unknown[]) => Promise<unknown>;
type Implementation = (...args: never[]) => unknown;

const checkedSchema = prop.function({
	args: [prop.any().optional(), prop.any().optional(), prop.any().optional()],
	returns: prop.any().optional(),
});

let renders = 0;

/** Every way a function is called from the other window. */
const CONNECTIONS = [
	["a checked callback prop", "prop", checkedSchema],
	["an unchecked callback prop", "prop", prop.function.unchecked()],
	["a checked exported method", "export", checkedSchema],
	["an unchecked exported method", "export", prop.function.unchecked()],
] as const;

/** Supplies a function from one window and returns it as the other sees it. */
async function connect(
	direction: "prop" | "export",
	schema: (typeof CONNECTIONS)[number][2],
	implementation: Implementation,
): Promise<Call> {
	const harness = createIframeIntegrationHarness();
	const definitions = { run: schema.optional() };
	const exportsSchema = prop.object({ run: schema });
	const instance = create({
		tag: `integration-call-values-${renders++}`,
		url: "https://host.example.com/widget",
		props: definitions,
		exports: exportsSchema,
	})(
		direction === "prop"
			? { run: implementation as (...args: unknown[]) => unknown }
			: {},
	);
	const { host, hostProps } = await harness.renderHost(instance, definitions);
	if (direction === "prop") return hostProps.run as Call;
	await host.export({ run: implementation });
	return instance.exports?.run as unknown as Call;
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe.each(CONNECTIONS)("a call to %s", (_name, direction, schema) => {
	const start = new Date("2026-01-02T03:04:05.678Z");

	it("carries Dates in arguments and results", async () => {
		let received: unknown[] = [];
		const run = await connect(direction, schema, (...args: unknown[]) => {
			received = args;
			return { end: start, all: [start] };
		});
		const result = await run(start, { nested: [{ start }] });
		expect(received.slice(0, 2)).toEqual([start, { nested: [{ start }] }]);
		expect(received[0]).toBeInstanceOf(Date);
		expect(result).toEqual({ end: start, all: [start] });
		expect((result as { end: unknown }).end).toBeInstanceOf(Date);
		await expect(run(new Date(Number.NaN))).resolves.toBeDefined();
		expect(received[0]).toEqual(new Date(Number.NaN));
	});

	it("keeps undefined between arguments and leaves trailing ones out", async () => {
		const run = await connect(direction, schema, (...args: unknown[]) => [
			args.map((arg) => (arg === undefined ? "undefined" : arg)),
			args.length,
		]);
		const omitted = { toJSON: () => undefined };
		// The consumer checks its callback, so it fills in every declared argument.
		const filled = direction === "prop" && schema === checkedSchema;
		const seen = (...values: unknown[]) =>
			filled
				? [[...values, "undefined", "undefined", "undefined"].slice(0, 3), 3]
				: [values, values.length];
		await expect(run(undefined, 1)).resolves.toEqual(seen("undefined", 1));
		await expect(run(omitted, 1, undefined, omitted)).resolves.toEqual(
			seen("undefined", 1),
		);
		await expect(run(undefined, undefined)).resolves.toEqual(seen());
		await expect(run(null)).resolves.toEqual(seen(null));
	});

	it("delivers data shaped like a marker unchanged, both ways", async () => {
		const MARKER = "__forgeframe_wire_type__";
		const run = await connect(direction, schema, (value: unknown) => value);
		for (const value of [
			{ [MARKER]: "undefined" },
			{ [MARKER]: "date", __forgeframe_wire_value__: "2026" },
			{ [MARKER]: "function", id: "a", name: "b" },
			{ list: [{ [MARKER]: "record", __forgeframe_wire_value__: {} }] },
		])
			await expect(run(value)).resolves.toEqual(value);
	});

	it("applies the rules of props to other values", async () => {
		class Point {
			x = 1;
			get double() {
				return this.x * 2;
			}
		}
		const value = () => ({
			omitted: undefined,
			url: new URL("https://example.com/a"),
			point: new Point(),
		});
		const received = vi.fn();
		const run = await connect(direction, schema, (arg: unknown) => {
			received(arg);
			return value();
		});
		const expected = { url: "https://example.com/a", point: { x: 1 } };
		await expect(run(value())).resolves.toStrictEqual(expected);
		expect(received.mock.calls[0]?.[0]).toStrictEqual(expected);
	});

	const cyclic: { self?: unknown } = {};
	cyclic.self = cyclic;

	it.each([
		["a Map", () => new Map(), "deep.0: Map"],
		["NaN", () => Number.NaN, "deep.0: NaN"],
		["a symbol", () => Symbol("no"), "deep.0: symbol"],
		["a cycle", () => cyclic, "Circular reference detected"],
		["an undefined array entry", () => undefined, "undefined array entry"],
		["a BigInt", () => 1n, "deep.0: "],
		["a window", frameWindow, "deep.0: Window"],
	])(
		"rejects %s with VALIDATION and its path, in arguments and results",
		async (_kind, make, message) => {
			const received = vi.fn((fail: unknown) =>
				fail === "result" ? { deep: [make()] } : "ok",
			);
			const run = await connect(direction, schema, received);
			const inArguments = await run(1, { deep: [make()] }).catch(
				(error: unknown) => error,
			);
			expect(inArguments).toEqual(forgeFrameError("VALIDATION", message));
			expect(received).not.toHaveBeenCalled();
			const inResult = await run("result").catch((error: unknown) => error);
			expect(inResult).toEqual(forgeFrameError("VALIDATION", message));
			if (message.startsWith("deep")) {
				expect((inArguments as Error).message).toContain("args.1.deep.0");
				expect((inResult as Error).message).toContain("result.deep.0");
			}
			await expect(run("recovered")).resolves.toBe("ok");
		},
	);

	it("rejects a DOM event and shows the fix", async () => {
		const received = vi.fn();
		const run = await connect(direction, schema, received);
		const button = document.createElement("button");
		const failures: Promise<unknown>[] = [];
		button.onclick = (event) => {
			failures.push(run(event), run({ event }));
		};
		button.click();
		const message = (path: string) =>
			`Cannot send a DOM event at ${path}. A click handler such as onClick={props.onCancel} passes its event to the callback; write onClick={() => props.onCancel()} instead.`;
		await expect(failures[0]).rejects.toThrow(
			forgeFrameError("VALIDATION", message("args.0")),
		);
		await expect(failures[1]).rejects.toThrow(
			forgeFrameError("VALIDATION", message("args.0.event")),
		);
		expect(received).not.toHaveBeenCalled();
	});

	it("rejects a React event and shows the fix", async () => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
		const received = vi.fn();
		const run = await connect(direction, schema, received);
		const container = document.createElement("div");
		document.body.append(container);
		const root = createRoot(container);
		let failure: Promise<unknown> | undefined;
		await React.act(async () =>
			root.render(
				React.createElement("button", {
					type: "button",
					onClick: (event: React.MouseEvent) => {
						failure = run(event);
						failure.catch(() => {});
					},
				}),
			),
		);
		container.querySelector("button")?.click();
		await expect(failure).rejects.toThrow(
			forgeFrameError(
				"VALIDATION",
				"Cannot send a DOM event at args.0. A click handler",
			),
		);
		expect(received).not.toHaveBeenCalled();
		await React.act(async () => root.unmount());
	});
});

describe("a callback that takes no arguments", () => {
	it("explains a passed click event instead of counting arguments", async () => {
		const run = await connect(
			"prop",
			prop.function({ args: [] }) as never,
			vi.fn(),
		);
		await expect(run(new MouseEvent("click"))).rejects.toThrow(
			forgeFrameError("VALIDATION", "write onClick={() => props.onCancel()}"),
		);
	});
});

describe("call checks", () => {
	it("run on the decoded values, with paths into nested schemas", async () => {
		const definitions = {
			onBook: prop.function({
				args: [prop.object({ start: prop.date() })],
				returns: prop.object({ end: prop.date() }),
			}),
		};
		const harness = createIframeIntegrationHarness();
		const start = new Date(0);
		let end: unknown = new Date(1);
		const onBook = vi.fn(() => ({ end }) as { end: Date });
		const instance = create({
			tag: "integration-call-date-checks",
			url: "https://host.example.com/widget",
			props: definitions,
		})({ onBook });
		const { hostProps } = await harness.renderHost(instance, definitions);
		await expect(hostProps.onBook({ start })).resolves.toEqual({
			end: new Date(1),
		});
		expect(onBook).toHaveBeenCalledExactlyOnceWith({ start });
		await expect(
			hostProps.onBook({ start: start.toISOString() as unknown as Date }),
		).rejects.toThrow(forgeFrameError("VALIDATION", "args.0.start"));
		end = "1970-01-01T00:00:00.001Z";
		await expect(hostProps.onBook({ start })).rejects.toThrow(
			forgeFrameError("VALIDATION", "result.end"),
		);
	});

	it("reads a throwing getter or toJSON() result as the call's failure", async () => {
		const result = {
			toJSON() {
				throw new RangeError("cannot encode");
			},
		};
		const run = await connect("prop", prop.function.unchecked(), () => result);
		await expect(run()).rejects.toThrow("cannot encode");
		await expect(run(result)).rejects.toThrow("cannot encode");
	});
});

it("names the root when a DOM event is the whole export", async () => {
	const definitions = { label: prop.string() };
	const harness = createIframeIntegrationHarness();
	const instance = create({
		tag: "call-values-exported-event",
		url: "https://host.example.com/widget",
		props: definitions,
	})({ label: "x" });
	const { host } = await harness.renderHost(instance, definitions);
	await expect(host.export(new Event("click") as never)).rejects.toThrow(
		forgeFrameError("VALIDATION", "Cannot send a DOM event at the root. A"),
	);
});
