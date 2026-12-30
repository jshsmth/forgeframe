/**
 * Integration tests for `prop.function({ args, returns })`: the window that owns
 * the function checks its arguments, and the calling window checks its result.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import { create, prop } from "@/index";
import type {
	CheckedPropsDefinition,
	InferablePropsDefinition,
	InferPropsInput,
	StandardSchemaV1,
} from "@/types";
import { forgeFrameError } from "../forgeframe-error";
import { createIframeIntegrationHarness } from "./helpers";

const HOST_URL = "https://host.example.com/widget";

/** A remote function called with whatever the other window sends. */
type Unchecked = (...args: unknown[]) => Promise<unknown>;

let renders = 0;

async function renderWithHost<const D extends InferablePropsDefinition>(
	definitions: D,
	input: InferPropsInput<D>,
	hostDefinitions?: InferablePropsDefinition,
) {
	const harness = createIframeIntegrationHarness();
	const instance = create<D>({
		tag: `integration-function-schemas-${renders++}`,
		url: HOST_URL,
		props: definitions as D & CheckedPropsDefinition<D>,
	})(input);
	const { hostProps } = await harness.renderHost(
		instance,
		hostDefinitions ?? definitions,
	);
	return {
		harness,
		instance,
		hostProps: hostProps as Record<string, Unchecked>,
		call: (name: string, ...args: unknown[]) =>
			(hostProps as Record<string, Unchecked>)[name]?.(...args),
	};
}

const payment = {
	onPaid: prop.function({
		args: [
			prop.object({ transactionId: prop.string() }),
			prop.number().optional(),
		],
		returns: prop.boolean(),
	}),
};

describe("prop.function schemas", () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("passes valid arguments to the callback and its result to the host", async () => {
		const onPaid = vi.fn(() => true);
		const { call } = await renderWithHost(payment, { onPaid });
		await expect(call("onPaid", { transactionId: "t1" }, 2)).resolves.toBe(
			true,
		);
		await expect(call("onPaid", { transactionId: "t2" })).resolves.toBe(true);
		expect(onPaid.mock.calls).toEqual([
			[{ transactionId: "t1" }, 2],
			[{ transactionId: "t2" }, undefined],
		]);
	});

	it.each([
		[
			"a wrong type",
			[{ transactionId: { $ne: null } }],
			"args.0.transactionId: Expected string",
		],
		["a missing argument", [], "args.0: Required"],
		["a null argument", [null], "args.0: Expected a value, got null"],
		[
			"an extra argument",
			[{ transactionId: "t1" }, 1, "extra"],
			"Expected at most 2 arguments, got 3",
		],
	])(
		"rejects %s with VALIDATION and never runs the callback",
		async (_kind, args, message) => {
			const onPaid = vi.fn(() => true);
			const { call } = await renderWithHost(payment, { onPaid });
			await expect(call("onPaid", ...args)).rejects.toThrow(
				forgeFrameError("VALIDATION", message),
			);
			expect(onPaid).not.toHaveBeenCalled();
		},
	);

	it("omits trailing undefined arguments, which JSON would turn into null", async () => {
		const onPaid = vi.fn(() => true);
		const { call } = await renderWithHost(payment, { onPaid });
		await expect(
			call("onPaid", { transactionId: "t1" }, undefined),
		).resolves.toBe(true);
	});

	it("rejects a bad result in the host after the callback ran", async () => {
		const onPaid = vi.fn(() => "yes" as unknown as boolean);
		const { call } = await renderWithHost(payment, { onPaid });
		await expect(call("onPaid", { transactionId: "t1" })).rejects.toThrow(
			forgeFrameError("VALIDATION", "result: Expected boolean"),
		);
		expect(onPaid).toHaveBeenCalledOnce();
	});

	it("keeps a throwing callback's own error", async () => {
		const { call } = await renderWithHost(payment, {
			onPaid: async () => {
				throw new Error("card declined");
			},
		});
		const error = await call("onPaid", { transactionId: "t1" })?.catch(
			(reason: unknown) => reason,
		);
		expect(error).toMatchObject({ message: "card declined" });
		expect(error).not.toHaveProperty("code");
	});

	const loose = { onPaid: prop.function.unchecked() };

	it("checks arguments and not the result when only the consumer declares schemas", async () => {
		const onPaid = vi.fn(() => "yes" as unknown as boolean);
		const consumerChecks = await renderWithHost(payment, { onPaid }, loose);
		await expect(consumerChecks.call("onPaid", 1)).rejects.toThrow(
			forgeFrameError("VALIDATION"),
		);
		expect(onPaid).not.toHaveBeenCalled();
		await expect(
			consumerChecks.call("onPaid", { transactionId: "t1" }),
		).resolves.toBe("yes");
	});

	it("checks the result and not the arguments when only the host declares schemas", async () => {
		const onPaid = vi.fn((_payment: unknown) => "yes");
		const hostChecks = await renderWithHost(loose, { onPaid }, payment);
		await expect(hostChecks.call("onPaid", 1)).rejects.toThrow(
			forgeFrameError("VALIDATION", "result"),
		);
		expect(onPaid).toHaveBeenCalledExactlyOnceWith(1);
	});

	it("passes schema output on, and accepts Standard Schema validators", async () => {
		const definitions = {
			onSave: prop.function({
				args: [z.string().trim(), z.number().default(7)],
				returns: z.object({ id: z.string().trim() }),
			}),
		};
		const onSave = vi.fn((label: string) => ({ id: ` ${label} ` }));
		const { call } = await renderWithHost(definitions, { onSave });
		await expect(call("onSave", "  a  ")).resolves.toEqual({ id: "a" });
		expect(onSave).toHaveBeenCalledExactlyOnceWith("a", 7);
	});

	it("refuses an asynchronous argument schema without running the callback", async () => {
		const asynchronous: StandardSchemaV1<string> = {
			"~standard": {
				version: 1,
				vendor: "test",
				validate: async (value) => ({ value: value as string }),
			},
		};
		const onSave = vi.fn();
		const { call } = await renderWithHost(
			{ onSave: prop.function({ args: [asynchronous] }) },
			{ onSave },
		);
		await expect(call("onSave", "a")).rejects.toThrow(
			forgeFrameError("VALIDATION", "async schema"),
		);
		expect(onSave).not.toHaveBeenCalled();
	});

	it("takes no arguments when args is empty", async () => {
		const onDone = vi.fn();
		const { call } = await renderWithHost(
			{ onDone: prop.function({ args: [] }) },
			{ onDone },
		);
		await expect(call("onDone", 1)).rejects.toThrow(
			forgeFrameError("VALIDATION", "Expected at most 0 arguments, got 1"),
		);
		expect(onDone).not.toHaveBeenCalled();
		await expect(call("onDone")).resolves.toBeUndefined();
	});

	describe("without a returns schema", () => {
		const silent = { onDone: prop.function({ args: [] }) };
		const unchecked = { onDone: prop.function.unchecked() };
		const cyclic: { self?: unknown } = {};
		cyclic.self = cyclic;

		it.each([
			["a value", () => "secret"],
			["a promised value", async () => "secret"],
			["a value that cannot be encoded", () => 1n],
			["a cycle", () => cyclic],
		])("the owner drops %s before it is encoded", async (_kind, onDone) => {
			// The unchecked host would deliver whatever the consumer sent.
			const { call, harness } = await renderWithHost(
				silent,
				{ onDone },
				unchecked,
			);
			const posted = vi.spyOn(harness.hostWindow, "postMessage");
			await expect(call("onDone")).resolves.toBeUndefined();
			expect(JSON.stringify(posted.mock.calls)).not.toContain("secret");
		});

		it("the caller ignores a value from an owner that declares none", async () => {
			const { call } = await renderWithHost(
				unchecked,
				{ onDone: () => "value" },
				silent,
			);
			await expect(call("onDone")).resolves.toBeUndefined();
		});

		it("waits for a returned promise and passes its rejection on", async () => {
			let finish = (_error?: Error): void => {};
			const onDone = vi.fn(
				() =>
					new Promise<void>((resolve, reject) => {
						finish = (error) => (error ? reject(error) : resolve());
					}),
			);
			const { call } = await renderWithHost(silent, { onDone });
			const settled = vi.fn();
			const first = call("onDone");
			void first?.then(settled);
			await vi.waitFor(() => expect(onDone).toHaveBeenCalledOnce());
			await new Promise((resolve) => setTimeout(resolve, 20));
			expect(settled).not.toHaveBeenCalled();
			finish();
			await first;
			const second = call("onDone");
			await new Promise((resolve) => setTimeout(resolve, 20));
			finish(new Error("card declined"));
			await expect(second).rejects.toThrow("card declined");
		});
	});

	it("leaves an unchecked function's arguments and result unchecked", async () => {
		const onAnything = vi.fn((...args: unknown[]) => args.length);
		const { call } = await renderWithHost(
			{ onAnything: prop.function.unchecked() },
			{ onAnything },
		);
		await expect(call("onAnything", 1, "two", { three: 3 })).resolves.toBe(3);
		expect(onAnything).toHaveBeenCalledExactlyOnceWith(1, "two", { three: 3 });
	});

	it.each([
		["no options", undefined],
		["options without args", { returns: prop.string() }],
		["args set to undefined", { args: undefined }],
	])("refuses %s and names both replacements", (_kind, options) => {
		const build = () => prop.function(options as never);
		for (const replacement of [
			"prop.function({ args: [...schemas], returns: schema })",
			"args: []",
			"prop.function.unchecked()",
		])
			expect(build).toThrow(forgeFrameError("VALIDATION", replacement));
	});

	it("keeps checking replaced callbacks through optional, nullable and default", async () => {
		const definitions = {
			onSave: prop
				.function({ args: [prop.string()], returns: prop.string() })
				.optional()
				.nullable()
				.default(() => () => "default"),
		};
		const { instance, hostProps } = await renderWithHost(definitions, {});
		const saved = hostProps.onSave as Unchecked;
		await expect(saved("a")).resolves.toBe("default");
		await expect(saved(1)).rejects.toThrow(forgeFrameError("VALIDATION"));
		const next = vi.fn((label: string) => `next ${label}`);
		await instance.updateProps({ onSave: next });
		await expect(saved("a")).resolves.toBe("next a");
		await expect(saved(1)).rejects.toThrow(forgeFrameError("VALIDATION"));
		expect(next).toHaveBeenCalledOnce();
	});

	it("applies each prop's schemas when one function is passed for several props", async () => {
		// biome-ignore lint/suspicious/noExplicitAny: One function serves differently typed props.
		const shared = vi.fn((value: any) => value);
		const { call } = await renderWithHost(
			{
				onText: prop.function({
					args: [prop.string()],
					returns: prop.string(),
				}),
				onNumber: prop.function({
					args: [prop.number()],
					returns: prop.number(),
				}),
				onAnything: prop.function.unchecked(),
			},
			{ onText: shared, onNumber: shared, onAnything: shared },
		);
		await expect(call("onText", "a")).resolves.toBe("a");
		await expect(call("onNumber", 1)).resolves.toBe(1);
		await expect(call("onText", 1)).rejects.toThrow(
			forgeFrameError("VALIDATION"),
		);
		await expect(call("onNumber", "a")).rejects.toThrow(
			forgeFrameError("VALIDATION"),
		);
		await expect(call("onAnything", true)).resolves.toBe(true);
	});

	it("keeps a nested callback's identity and ID across unrelated updates", async () => {
		const definitions = {
			config: prop.object({ onSave: payment.onPaid }),
			label: prop.string().optional(),
		};
		const { instance, hostProps } = await renderWithHost(definitions, {
			config: { onSave: () => true },
		});
		const live = hostProps as unknown as { config: { onSave: Unchecked } };
		const saved = live.config.onSave;
		await instance.updateProps({ label: "unrelated" });
		expect(live.config.onSave).toBe(saved);
		await expect(saved({ transactionId: "t1" })).resolves.toBe(true);
	});

	it("checks callbacks nested in objects, arrays, tuples and records", async () => {
		const save = prop.function({
			args: [prop.string()],
			returns: prop.string(),
		});
		const definitions = {
			nested: prop.object({
				list: prop.array(save),
				pair: prop.tuple(prop.string(), save),
				byName: prop.record(prop.object({ save })),
			}),
		};
		const onSave = vi.fn((label: string) =>
			label === "bad" ? (1 as unknown as string) : label,
		);
		const { hostProps } = await renderWithHost(definitions, {
			nested: {
				list: [onSave],
				pair: ["a", onSave],
				byName: { first: { save: onSave } },
			},
		});
		const { nested } = hostProps as unknown as {
			nested: {
				list: Unchecked[];
				pair: [string, Unchecked];
				byName: Record<string, { save: Unchecked }>;
			};
		};
		for (const callback of [
			nested.list[0],
			nested.pair[1],
			nested.byName.first?.save,
		]) {
			onSave.mockClear();
			await expect(callback?.(1)).rejects.toThrow(
				forgeFrameError("VALIDATION", "args.0"),
			);
			expect(onSave).not.toHaveBeenCalled();
			await expect(callback?.("ok")).resolves.toBe("ok");
			await expect(callback?.("bad")).rejects.toThrow(
				forgeFrameError("VALIDATION", "result"),
			);
		}
	});

	it("checks exported methods: arguments in the host, results in the consumer", async () => {
		const harness = createIframeIntegrationHarness();
		const Component = create({
			tag: "integration-export-schemas",
			url: HOST_URL,
			exports: prop.object({
				submit: prop.function({
					args: [prop.string()],
					returns: prop.boolean(),
				}),
			}),
		});
		const instance = Component();
		const { host } = await harness.renderHost(instance, Component);
		const submit = vi.fn((id: string) =>
			id === "bad" ? ("yes" as unknown as boolean) : true,
		);
		await harness.withHostGlobalsAsync(() => host.export({ submit }));
		const remote = instance.exports?.submit as unknown as Unchecked;
		await expect(remote(1)).rejects.toThrow(
			forgeFrameError("VALIDATION", "args.0"),
		);
		expect(submit).not.toHaveBeenCalled();
		await expect(remote("ok")).resolves.toBe(true);
		await expect(remote("bad")).rejects.toThrow(
			forgeFrameError("VALIDATION", "result"),
		);
	});

	it.each([
		["an unknown option", { args: [], arguments: [] }],
		["args that are not an array", { args: prop.string() }],
		["an args entry that is not a schema", { args: [String] }],
		["returns that is not a schema", { args: [], returns: "boolean" }],
		["options that are not an object", "string"],
	])("refuses %s", (_kind, options) => {
		expect(() => prop.function(options as never)).toThrow(
			forgeFrameError("VALIDATION", "prop.function() takes"),
		);
	});

	it.each([
		["directly", () => prop.union(payment.onPaid, prop.string())],
		[
			"inside another schema",
			() =>
				prop.union(
					prop.string(),
					prop.object({ list: prop.array(payment.onPaid.optional()) }),
				),
		],
	])("refuses a function with schemas %s in a union", (_where, build) => {
		expect(build).toThrow(forgeFrameError("VALIDATION", "prop.union()"));
	});
});
