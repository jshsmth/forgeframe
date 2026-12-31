/**
 * Integration tests for functions in the arguments and results of calls: their
 * checks and identity, and how long the window that owns one keeps it.
 */
import { describe, expect, it, vi } from "vitest";
import { create, prop } from "@/index";
import type { InferablePropsDefinition } from "@/types";
import { collectGarbage } from "../collect-garbage";
import { forgeFrameError } from "../forgeframe-error";
import { createIframeIntegrationHarness } from "./helpers";

type Call = (...args: unknown[]) => Promise<unknown>;

const listener = prop.function({
	args: [prop.number()],
	returns: prop.string(),
});

const subscriptions = {
	subscribe: prop.function({
		args: [listener],
		returns: prop.object({ unsubscribe: prop.function({ args: [listener] }) }),
	}),
};

let renders = 0;

async function connect(
	input: Record<string, unknown>,
	definitions: InferablePropsDefinition = { run: prop.function.unchecked() },
	hostDefinitions = definitions,
) {
	const harness = createIframeIntegrationHarness();
	const instance = create({
		tag: `integration-call-functions-${renders++}`,
		url: "https://host.example.com/widget",
		props: definitions as never,
		exports: prop.object({ run: prop.function.unchecked() }),
	})(input as never);
	const { host, hostProps, iframe } = await harness.renderHost(
		instance,
		hostDefinitions,
	);
	return {
		harness,
		instance,
		host,
		iframe,
		hostProps: hostProps as Record<string, Call>,
		subscribe: hostProps.subscribe as (
			next: unknown,
		) => Promise<{ unsubscribe: Call }>,
		run: (hostProps as Record<string, Call>).run as Call,
	};
}

/** Creates a function that only the returned weak reference knows about. */
function weakFunction<T>(use: (fn: () => string) => T): {
	ref: WeakRef<() => string>;
	used: T;
} {
	const fn = () => "called";
	return { ref: new WeakRef(fn), used: use(fn) };
}

/** Nothing limits how long a busy machine needs for a collection. */
const COLLECTION_TIMEOUT_MS = 15_000;
vi.setConfig({ testTimeout: 2 * COLLECTION_TIMEOUT_MS });

/**
 * Waits until nothing holds the functions. A collection takes a few passes, and
 * each one is slow on a busy machine. A function that is still held never passes.
 */
async function expectCollected(
	...refs: (WeakRef<() => string> | undefined)[]
): Promise<void> {
	expect(refs).not.toContain(undefined);
	await vi.waitFor(async () => {
		await collectGarbage();
		expect(refs.map((ref) => ref?.deref())).toEqual(refs.map(() => undefined));
	}, COLLECTION_TIMEOUT_MS);
}

describe("functions in calls", () => {
	it("keeps a function that a callback saved before it failed", async () => {
		let saved: Call | undefined;
		const { run } = await connect({
			run: (listener: Call) => {
				saved = listener;
				throw new Error("The rest failed");
			},
		});
		await expect(run(() => "still here")).rejects.toThrow("The rest failed");

		await expect(saved?.()).resolves.toBe("still here");
	});

	it("arrive callable in arguments and results, at any depth, both ways", async () => {
		const { harness, host, instance, run } = await connect({
			run: async (input: { on: { done: Call } }) => {
				const answer = await input.on.done("from the page");
				return { answer, later: [() => new Date(0)] };
			},
		});
		const done = vi.fn((text: string) => `${text}, seen`);
		const result = (await run({ on: { done } })) as {
			answer: string;
			later: Call[];
		};
		expect(result.answer).toBe("from the page, seen");
		await expect(result.later[0]?.()).resolves.toEqual(new Date(0));

		await harness.withHostGlobalsAsync(() =>
			host.export({ run: (next: Call) => next(() => "deep") }),
		);
		const exported = instance.exports?.run as unknown as Call;
		await expect(
			exported(async (inner: Call) => `got ${await inner()}`),
		).resolves.toBe("got deep");
	});

	it("keeps the function's name and always returns a promise", async () => {
		const { run } = await connect({ run: (fn: unknown) => fn });
		const returned = (await run(function named() {
			return 1;
		})) as Call;
		expect(returned.name).toBe("named");
		expect(returned()).toBeInstanceOf(Promise);
	});

	it("passes the same wrapper for the same function, so it can be removed again", async () => {
		const listeners = new Set<Call>();
		const { subscribe } = await connect(
			{
				subscribe: (next: Call) => {
					listeners.add(next);
					return { unsubscribe: (old: Call) => void listeners.delete(old) };
				},
			},
			subscriptions,
		);
		const onChange = vi.fn(String);
		const other = vi.fn(String);
		const { unsubscribe } = await subscribe(onChange);
		await subscribe(onChange);
		await subscribe(other);
		expect(listeners.size).toBe(2);
		await unsubscribe(onChange);
		await Promise.all([...listeners].map((next) => next(7)));
		expect(onChange).not.toHaveBeenCalled();
		expect(other).toHaveBeenCalledExactlyOnceWith(7);
	});

	it("checks a nested function with the local definition on each side", async () => {
		let next: Call | undefined;
		const { subscribe } = await connect(
			{
				subscribe: (received: Call) => {
					next = received;
					return { unsubscribe: () => {} };
				},
			},
			subscriptions,
		);
		let answer: unknown = "ok";
		const onChange = vi.fn(() => answer);
		const { unsubscribe } = await subscribe(onChange);
		// The host owns the listener, so it checks the arguments.
		await expect(next?.("seven")).rejects.toThrow(
			forgeFrameError("VALIDATION", "args.0: Expected number"),
		);
		expect(onChange).not.toHaveBeenCalled();
		await expect(next?.(7)).resolves.toBe("ok");
		// The page calls it, so it checks the result.
		answer = 1;
		await expect(next?.(7)).rejects.toThrow(
			forgeFrameError("VALIDATION", "result: Expected string"),
		);
		// The page owns unsubscribe, which needs a function.
		await expect(unsubscribe("not a function")).rejects.toThrow(
			forgeFrameError("VALIDATION", "args.0"),
		);
	});

	it("never takes checks from the other window", async () => {
		const loose = { subscribe: prop.function.unchecked() };
		let next: Call | undefined;
		const { subscribe } = await connect(
			{
				subscribe: (received: Call) => {
					next = received;
					return { unsubscribe: () => {} };
				},
			},
			subscriptions,
			loose,
		);
		const onChange = vi.fn(() => 1);
		await subscribe(onChange);
		// Only the page declares checks, so only the result is checked.
		await expect(next?.("seven")).rejects.toThrow(
			forgeFrameError("VALIDATION", "result"),
		);
		expect(onChange).toHaveBeenCalledExactlyOnceWith("seven");
	});

	it("drops a result without a returns schema, functions included", async () => {
		const { ref, used } = weakFunction((fn) =>
			connect(
				{ run: () => ({ fn }) },
				{ run: prop.function.unchecked() },
				{ run: prop.function({ args: [] }) },
			),
		);
		const { run, instance } = await used;
		await expect(run()).resolves.toBeUndefined();
		await instance.updateProps({ run: () => null } as never);
		await expectCollected(ref);
	});
});

describe("how long a function sent in a call lives", () => {
	it("as long as the other window holds it, and no longer", async () => {
		let held: Call | undefined;
		const { run } = await connect({
			run: (fn: Call) => {
				held = fn;
			},
		});
		const { ref, used } = weakFunction((fn) => run(fn));
		await used;
		await collectGarbage();
		await expect(held?.()).resolves.toBe("called");
		expect(ref.deref()).toBeDefined();

		held = undefined;
		await expectCollected(ref);
	});

	it("covers a function in a result, held by the caller", async () => {
		const refs: WeakRef<() => string>[] = [];
		const { run } = await connect({
			run: () => {
				const { ref, used } = weakFunction((fn) => fn);
				refs.push(ref);
				return used;
			},
		});
		let held: Call | undefined = (await run()) as Call;
		await collectGarbage();
		await expect(held()).resolves.toBe("called");
		held = undefined;
		await expectCollected(refs[0]);
	});

	it("does not outlive a call that could not be sent", async () => {
		const received = vi.fn();
		const { run } = await connect({ run: received });
		const refs = [new Map(), 1n].map(async (bad) => {
			const { ref, used } = weakFunction((fn) => run([fn, bad]));
			const error = await used.catch((reason: unknown) => reason);
			expect(error).toEqual(forgeFrameError("VALIDATION"));
			// V8 keeps the functions of a stack alive until it is first read.
			void (error as Error).stack;
			return ref;
		});
		await expectCollected(...(await Promise.all(refs)));
	});

	it("does not outlive a result that could not be sent", async () => {
		const refs: WeakRef<() => string>[] = [];
		const bad = [new Map(), 1n];
		const { run } = await connect({
			run: () => {
				const { ref, used } = weakFunction((fn) => fn);
				refs.push(ref);
				return [used, bad.pop()];
			},
		});
		await expect(run()).rejects.toThrow(forgeFrameError("VALIDATION"));
		await expect(run()).rejects.toThrow(forgeFrameError("VALIDATION"));
		await expectCollected(...refs);
	});

	it("does not outlive a call to a function that is gone", async () => {
		const nested = { config: prop.any<{ run: Call }>() };
		const replaced = await connect({ config: { run: () => 1 } }, nested);
		const stale = (replaced.hostProps.config as unknown as { run: Call }).run;
		await replaced.instance.updateProps({ config: { run: () => 2 } } as never);
		const { ref, used } = weakFunction((fn) => stale(fn));
		await expect(used).rejects.toThrow(forgeFrameError("CLOSED"));
		await expectCollected(ref);
	});

	it("has no effect on the limit of 500 callbacks in props and exports", async () => {
		const held: unknown[] = [];
		const { run, instance } = await connect(
			{ run: (fns: unknown) => void held.push(fns), list: [] },
			{ run: prop.function.unchecked(), list: prop.any<unknown>() },
		);
		await run(Array.from({ length: 600 }, (_, index) => () => index));
		await expect((held[0] as Call[] | undefined)?.[599]?.()).resolves.toBe(599);
		const props = Array.from({ length: 499 }, (_, index) => () => index);
		await instance.updateProps({ list: props } as never);
		await expect(
			instance.updateProps({ list: [...props, () => 1] } as never),
		).rejects.toThrow(forgeFrameError("CAPACITY"));
	});

	it("rejects a call past 500,000 held functions and keeps every held one", async () => {
		const held: Call[] = [];
		const { run } = await connect({
			run: (fns: Call[]) => {
				for (const fn of fns) held.push(fn);
			},
		});
		const batch = (length: number) =>
			Array.from({ length }, (_, index) => () => index);
		await run(batch(499_999));
		await expect(run(batch(2))).rejects.toThrow(
			forgeFrameError("CAPACITY", "500000"),
		);
		expect(held).toHaveLength(499_999);
		await expect(held[0]?.()).resolves.toBe(0);
		// The refused call left no registrations, so one more still fits.
		await run(batch(1));
		await expect(held[499_999]?.()).resolves.toBe(0);
	}, 60_000);
});

describe("the end of a session", () => {
	/** A page and a host that each hold a function the other sent in a call. */
	async function exchange() {
		let fromHost: Call | undefined;
		const page = weakFunction((fn) => fn);
		let pageFunction: Call | undefined = page.used as unknown as Call;
		const connected = await connect({
			run: (fn: Call) => {
				fromHost = fn;
				return pageFunction;
			},
		});
		const hostSide = weakFunction((fn) => connected.run(fn));
		const fromPage = (await hostSide.used) as Call;
		pageFunction = undefined;
		page.used = undefined as never;
		return {
			...connected,
			fromPage,
			fromHost: fromHost as unknown as Call,
			pageRef: page.ref,
			hostRef: hostSide.ref,
		};
	}

	it("host.destroy() releases both windows' functions, which then reject", async () => {
		const { harness, host, fromPage, fromHost, pageRef, hostRef } =
			await exchange();
		harness.withHostGlobals(() => host.destroy());
		await harness.flushMessages();
		await expect(fromHost()).rejects.toThrow(forgeFrameError("CLOSED"));
		await expect(fromPage()).rejects.toThrow(forgeFrameError("CLOSED"));
		await expectCollected(pageRef, hostRef);
	});

	it("instance.close() releases them too", async () => {
		const { instance, fromHost, pageRef } = await exchange();
		await instance.close();
		await expect(fromHost()).rejects.toThrow(forgeFrameError("CLOSED"));
		await expectCollected(pageRef);
	});

	it("a reloaded host starts without the functions of the old one", async () => {
		const { harness, host, fromHost, fromPage, pageRef } = await exchange();
		// A replaced document runs no teardown.
		const silenced = vi
			.spyOn(harness.consumerWindow, "postMessage")
			.mockImplementation(() => {});
		harness.withHostGlobals(() => host.destroy());
		silenced.mockRestore();
		const nextHost = harness.bootstrapHost({ run: prop.function.unchecked() });
		const props = (await nextHost?.ready) as unknown as { run: Call };
		await expect(fromHost()).rejects.toThrow(forgeFrameError("CLOSED"));
		await expect(fromPage()).rejects.toThrow(forgeFrameError("CLOSED"));
		await expectCollected(pageRef);
		// The new session exchanges functions of its own.
		await expect(props.run(() => "new")).resolves.toBeUndefined();
	});

	it("discards the result of a callback that finishes afterwards", async () => {
		let finish: (value: unknown) => void = () => {};
		const { harness, host, run } = await connect({
			run: () =>
				new Promise((resolve) => {
					finish = resolve;
				}),
		});
		const pending = run();
		await harness.flushMessages();
		harness.withHostGlobals(() => host.destroy());
		await expect(pending).rejects.toThrow(forgeFrameError("CLOSED"));
		await harness.flushMessages();
		const { ref } = weakFunction((fn) => finish({ fn }));
		finish = () => {};
		await expectCollected(ref);
	});
});
