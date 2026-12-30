/**
 * Integration tests for promises as values: in props, exports, arguments and
 * results, checked and unchecked, and until the end of a session.
 */
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { create, type PropSchema, prop } from "@/index";
import { propsToRequestParams } from "@/props/normalize";
import type { InferablePropsDefinition } from "@/types";
import { collectGarbage } from "../collect-garbage";
import { forgeFrameError } from "../forgeframe-error";
import { createIframeIntegrationHarness } from "./helpers";
import { connectPlaces, PLACES } from "./value-places";

const url = "https://host.example.com/widget";

type Call = (...args: unknown[]) => Promise<unknown>;

/** A promise with the functions that settle it. */
function defer<T = unknown>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<T>((onResolve, onReject) => {
		resolve = onResolve;
		reject = onReject;
	});
	return { promise, resolve, reject };
}

const never = () => new Promise<never>(() => {});

let renders = 0;

async function connect<const D extends InferablePropsDefinition>(
	definitions: D,
	input: Record<string, unknown>,
	exports: unknown = undefined,
) {
	const harness = createIframeIntegrationHarness();
	const instance = create({
		tag: `promise-values-${renders++}`,
		url,
		props: definitions as never,
	})(input as never);
	const rendered = await harness.renderHost(instance, definitions);
	if (exports) await rendered.host.export(exports as object);
	return {
		harness,
		instance,
		update: (props: object) => instance.updateProps(props as never),
		exported: () => instance.exports as unknown as Record<string, unknown>,
		...rendered,
	};
}

const unhandled = vi.fn();
beforeEach(() => {
	unhandled.mockClear();
	process.on("unhandledRejection", unhandled);
});
afterEach(async () => {
	await new Promise((resolve) => setTimeout(resolve, 5));
	process.off("unhandledRejection", unhandled);
	expect(unhandled).not.toHaveBeenCalled();
	vi.restoreAllMocks();
});

describe.each(PLACES)("in %s", (place) => {
	it("a promise settles with the same kind of value", async () => {
		const send = (await connectPlaces())[place];
		const { promise, resolve } = defer();
		const sent = await send({ list: [promise] });
		resolve({
			date: new Date(5),
			error: new TypeError("inner"),
			pattern: /a/g,
			run: (count: number) => count + 1,
			later: Promise.resolve(Promise.resolve("deep")),
		});
		for (const { list } of sent as { list: [unknown] }[]) {
			expect(list[0]).toBeInstanceOf(Promise);
			const value = (await list[0]) as Record<string, unknown>;
			expect(value).toMatchObject({ date: new Date(5), pattern: /a/g });
			expect(value.error).toBeInstanceOf(Error);
			await expect((value.run as Call)(1)).resolves.toBe(2);
			await expect(value.later).resolves.toBe("deep");
		}
	});

	it("a promise that has settled already arrives as one", async () => {
		const send = (await connectPlaces())[place];
		const failed = Promise.reject(
			Object.assign(new RangeError("too much"), { code: "E_MAX" }),
		);
		failed.catch(() => undefined);
		const foreign = runInNewContext("Promise.resolve(3)") as Promise<number>;
		for (const sent of await send([Promise.resolve(1), foreign, failed])) {
			const [one, three, rejected] = sent as Promise<unknown>[];
			await expect(one).resolves.toBe(1);
			await expect(three).resolves.toBe(3);
			const error = (await rejected?.catch((e: unknown) => e)) as Error;
			expect(error).toBeInstanceOf(Error);
			expect(error.message).toBe("too much");
			expect(error.cause).toEqual({ name: "RangeError", code: "E_MAX" });
		}
	});

	it("the same promise arrives as the same one", async () => {
		const send = (await connectPlaces())[place];
		const { promise } = defer();
		const [first] = (await send([promise, { again: promise }])) as [
			[Promise<unknown>, { again: Promise<unknown> }],
		];
		expect(first[1].again).toBe(first[0]);
		await collectGarbage();
		const [second] = (await send([promise])) as [[Promise<unknown>]];
		expect(second[0]).toBe(first[0]);
	});

	it("only the promise rejects when its value cannot cross", async () => {
		const send = (await connectPlaces())[place];
		for (const sent of await send([Promise.resolve({ deep: new Map() }), 1])) {
			const [promise, one] = sent as [Promise<unknown>, number];
			expect(one).toBe(1);
			await expect(promise).rejects.toThrow(
				forgeFrameError("VALIDATION", "Cannot send a value at result.deep"),
			);
		}
	});

	it("a rejection that nobody handles stays silent in both windows", async () => {
		const send = (await connectPlaces())[place];
		const { promise, reject } = defer();
		await send({ promise });
		reject(new Error("nobody looks"));
		await collectGarbage();
	});
});

it("leaves other objects with a then method as they are", async () => {
	const send = (await connectPlaces())["a prop"];
	const name = "then";
	const thenable = { [name]: () => 1 };
	const [value] = (await send([thenable])) as [[{ then: Call }]];
	await expect(value[0].then()).resolves.toBe(1);
});

it.each(PLACES)(
	"rejects a library's own kind of promise in %s",
	async (place) => {
		const send = (await connectPlaces())[place];
		class Query {
			table = "cards";
		}
		const name = "then";
		Object.assign(Query.prototype, { [name]: () => undefined });
		await expect(send({ query: new Query() })).rejects.toThrow(
			forgeFrameError("VALIDATION", "query: a library's own promise"),
		);
	},
);

describe("prop.promise()", () => {
	const definitions = {
		quote: prop.promise(prop.object({ total: prop.number() })),
		later: prop.promise(prop.date()).optional(),
		run: prop.function({
			args: [prop.promise(prop.function({ args: [prop.number()] }))],
			returns: prop.object({ done: prop.promise(prop.string()) }),
		}),
	};
	const run = vi.fn(async (_later: Promise<unknown>) => ({
		done: Promise.resolve("ok" as unknown),
	}));
	const quote = Promise.resolve({ total: 1 } as unknown);

	it("checks the value in the window that receives it", async () => {
		const bad = await connect(definitions, {
			quote: Promise.resolve({ total: "1" }),
			run,
		});
		await expect(bad.hostProps.quote).rejects.toThrow(
			forgeFrameError(
				"VALIDATION",
				"Validation failed: result.total: Expected number",
			),
		);
		await bad.update({ quote });
		await expect(bad.hostProps.quote).resolves.toEqual({ total: 1 });

		await expect(
			(await bad.hostProps.run(Promise.resolve(() => undefined))).done,
		).resolves.toBe("ok");
		run.mockResolvedValue({ done: Promise.resolve(5) });
		await expect(
			(await bad.hostProps.run(Promise.resolve(() => undefined))).done,
		).rejects.toThrow(forgeFrameError("VALIDATION", "result"));
	});

	it("checks calls of a function that the promise gives", async () => {
		const { hostProps } = await connect(definitions, { quote, run });
		const listen = vi.fn();
		await hostProps.run(Promise.resolve(listen));
		const received = (await run.mock.lastCall?.[0]) as Call;
		await expect(received("one")).rejects.toThrow(
			forgeFrameError("VALIDATION", "args.0: Expected number"),
		);
		await received(1);
		expect(listen).toHaveBeenCalledExactlyOnceWith(1);
	});

	it("refuses anything else", async () => {
		const { hostProps, update } = await connect(definitions, { quote, run });
		await expect(hostProps.run((() => 1) as never)).rejects.toThrow(
			forgeFrameError("VALIDATION", "args.0: Expected Promise, got function"),
		);
		await expect(update({ quote: { total: 1 } })).rejects.toThrow(
			forgeFrameError("VALIDATION", "Expected Promise, got object"),
		);
	});

	it("needs the schema of its value, and cannot be in a union", () => {
		expect(() => (prop.promise as () => unknown)()).toThrow(
			forgeFrameError(
				"VALIDATION",
				"prop.promise() needs the schema of its value",
			),
		);
		expect(() => prop.union(prop.promise(prop.any()), prop.string())).toThrow(
			forgeFrameError("VALIDATION", "prop.promise()"),
		);
	});

	it.each([
		["a result", (promise) => prop.function({ args: [], returns: promise })],
		["the value of a promise", prop.promise],
	] satisfies [string, (promise: PropSchema<unknown>) => unknown][])(
		"cannot check %s, which is awaited first",
		(_place, declare) => {
			const promise = prop.promise(prop.string());
			for (const schema of [promise, promise.optional()])
				expect(() => declare(schema)).toThrow(
					forgeFrameError(
						"VALIDATION",
						"use the schema of the value instead of prop.promise()",
					),
				);
		},
	);
});

describe("a promise that rejects while it waits to be sent", () => {
	const definitions = { quote: prop.any().optional() };
	const fails = () => ({ list: [Promise.reject(new Error("no quote"))] });
	const expectArrives = async (value: unknown) =>
		expect((value as ReturnType<typeof fails>).list[0]).rejects.toThrow(
			"no quote",
		);
	const wait = () => new Promise((resolve) => setTimeout(resolve, 10));

	it("is not unhandled in an update that waits for the render", async () => {
		const harness = createIframeIntegrationHarness();
		const instance = create({
			tag: `promise-values-${renders++}`,
			url,
			props: definitions,
		})();
		const container = document.createElement("div");
		document.body.append(container);
		const rendered = instance.render(container);
		const updated = instance.updateProps({ quote: fails() });
		await wait();
		const { hostProps } = await harness.bootstrapIframeHost(
			container,
			definitions,
		);
		await Promise.all([rendered, updated]);
		await expectArrives(hostProps.quote);
	});

	it("is not unhandled in props that wait for the render", async () => {
		const harness = createIframeIntegrationHarness();
		const instance = create({
			tag: `promise-values-${renders++}`,
			url,
			props: definitions,
		})({ quote: fails() });
		await wait();
		const { hostProps } = await harness.renderHost(instance, definitions);
		await expectArrives(hostProps.quote);
	});

	it("stays the page's own in a prop that is not sent", () => {
		const fail = vi.fn();
		const local = Promise.resolve();
		vi.spyOn(local, "then").mockImplementation(fail);
		create({
			tag: `promise-values-${renders++}`,
			url,
			props: { local: { schema: prop.any(), sendToHost: false } },
		})({ local: [local] });
		expect(fail).not.toHaveBeenCalled();
	});

	it("is not unhandled in an export that waits for another", async () => {
		const { host, exported } = await connect(definitions, {});
		const first = host.export({ first: 1 });
		const second = host.export({ quote: fails() });
		await wait();
		await Promise.all([first, second]);
		await expectArrives(exported().quote);
	});
});

describe("a promise in props", () => {
	const definitions = { value: prop.any(), run: prop.any().optional() };

	it("still settles after an update replaces it", async () => {
		const { promise, resolve } = defer();
		const { hostProps, update } = await connect(definitions, {
			value: { promise },
		});
		const old = (hostProps.value as { promise: Promise<unknown> }).promise;
		await update({ value: 1 });
		await update({ value: 2 });
		resolve("late");
		await expect(old).resolves.toBe("late");
	});

	it("stays the same promise when an update sends it again", async () => {
		const { promise } = defer();
		const { hostProps, update } = await connect(definitions, {
			value: [promise],
		});
		const [first] = hostProps.value as unknown[];
		await update({ value: [promise, 2] });
		expect((hostProps.value as unknown[])[0]).toBe(first);
	});

	it("counts as one of the 500 callbacks", async () => {
		const { update, hostProps } = await connect(definitions, { value: 0 });
		const promises = Array.from({ length: 501 }, never);
		await expect(update({ value: promises })).rejects.toThrow(
			forgeFrameError("CAPACITY"),
		);
		await update({ value: promises.slice(1) });
		expect(hostProps.value).toHaveLength(500);
	});

	it.each(["queryParam", "bodyParam"] as const)(
		"is refused as a %s",
		(option) => {
			expect(() =>
				propsToRequestParams(
					{ value: [Promise.resolve(1)] },
					{ value: { schema: prop.any(), [option]: true } },
					"https://host.example.com",
					option,
				),
			).toThrow(forgeFrameError("VALIDATION", "with a promise in it"));
		},
	);
});

describe("a promise that is sent on", () => {
	const definitions = { value: prop.any(), echo: prop.function.unchecked() };
	const echo = (value: unknown) => value;

	it("keeps its value after the first window has replaced it", async () => {
		const { hostProps, update } = await connect(definitions, {
			value: [Promise.resolve("kept")],
			echo,
		});
		const [first] = hostProps.value as [Promise<unknown>];
		await first;
		await update({ value: 1 });
		const [second] = (await (hostProps.echo as Call)([first])) as [
			Promise<unknown>,
		];
		await expect(second).resolves.toBe("kept");
	});

	it("keeps the code of an error that ForgeFrame raised", async () => {
		const { hostProps } = await connect(definitions, {
			value: [Promise.resolve(new Map())],
			echo,
		});
		const [first] = hostProps.value as [Promise<unknown>];
		const [second] = (await (hostProps.echo as Call)([first])) as [
			Promise<unknown>,
		];
		await expect(second).rejects.toThrow(forgeFrameError("VALIDATION"));
	});
});

describe("the end of a session", () => {
	const definitions = { value: prop.any(), hold: prop.function.unchecked() };

	/** Leaves open promises in both windows, received in every way. */
	async function open() {
		const page: Promise<unknown>[] = [];
		const widget: Promise<unknown>[] = [];
		const holdIn =
			(received: Promise<unknown>[]) =>
			([promise]: [Promise<unknown>]) => {
				received.push(promise);
				return [never()];
			};
		const connection = await connect(
			definitions,
			{ value: [never()], hold: holdIn(page) },
			{ value: [never()], hold: holdIn(widget) },
		);
		const { hostProps, exported } = connection;
		widget.push(
			(hostProps.value as [Promise<unknown>])[0],
			...((await (hostProps.hold as Call)([never()])) as [Promise<unknown>]),
		);
		page.push(
			(exported().value as [Promise<unknown>])[0],
			...((await (exported().hold as Call)([never()])) as [Promise<unknown>]),
		);
		const outcomes = (promises: Promise<unknown>[]) =>
			Promise.all(promises.map((promise) => promise.catch((e) => e)));
		return {
			...connection,
			outcomes: () => outcomes([...page, ...widget]),
			pageOutcomes: () => outcomes(page),
		};
	}
	const closed = (length: number) =>
		Array.from({ length }, () => forgeFrameError("CLOSED"));

	it("rejects open promises in both windows after host.destroy()", async () => {
		const { host, harness, outcomes } = await open();
		harness.withHostGlobals(() => host.destroy());
		await expect(outcomes()).resolves.toEqual(closed(6));
	});

	it("rejects them after instance.close()", async () => {
		const { instance, pageOutcomes } = await open();
		await instance.close();
		// The browser removes the other page.
		await expect(pageOutcomes()).resolves.toEqual(closed(3));
	});

	it("rejects them when the host reloads, and gives the new page the current ones", async () => {
		const { promise, resolve } = defer();
		const { host, harness, update, iframe, outcomes, exported } = await open();
		await update({ value: [promise] });
		harness.withHostGlobals(() => host.destroy());
		harness.attachHostToIframe(iframe);
		const next = harness.bootstrapHost(definitions);
		const props = (await next?.ready) as unknown as {
			value: [Promise<unknown>];
		};
		await expect(outcomes()).resolves.toEqual(closed(6));
		resolve("new page");
		await expect(props.value[0]).resolves.toBe("new page");
		await next?.export({ value: [Promise.resolve("again")] });
		await expect((exported().value as [unknown])[0]).resolves.toBe("again");
	});

	it("keeps nothing of a closed instance for a promise that never settles", async () => {
		const shared = never();
		const refs = await (async () => {
			const connection = await connect(definitions, {
				value: [shared],
				hold: () => [shared],
			});
			await (connection.hostProps.hold as Call)();
			await connection.instance.close();
			await connection.harness.cleanup();
			return [
				new WeakRef(connection.instance),
				new WeakRef(connection.host as object),
			];
		})();
		await vi.waitFor(async () => {
			await collectGarbage();
			expect(refs.map((ref) => ref.deref())).toEqual([undefined, undefined]);
		}, 10_000);
	}, 20_000);
});

it("frees a promise in a call once the other window has dropped it", async () => {
	const { hostProps } = await connect(
		{ hold: prop.function.unchecked() },
		{ hold: () => undefined },
	);
	const refs = await Promise.all(
		[Promise.resolve(1), never()].map(async (promise) => {
			const ref = new WeakRef(promise);
			await (hostProps.hold as Call)([promise]);
			return ref;
		}),
	);
	await vi.waitFor(async () => {
		await collectGarbage();
		expect(refs[0]?.deref()).toBeUndefined();
	}, 10_000);
}, 20_000);
