/**
 * Integration tests for functions and promises in calls between two widgets.
 * The page relays them: `alice` calls the exports of `bob`, and each has a
 * window of its own.
 */
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { Host } from "@/index";
import * as library from "@/index";
import { collectGarbage } from "../collect-garbage";
import { requireValue } from "../require-value";
import {
	createIframeIntegrationHarness,
	type IframeIntegrationHarness,
} from "./helpers";

type Call = (...args: unknown[]) => Promise<unknown>;

/** Each window has a copy of `ForgeFrameError`, so only the code identifies one. */
const failure = (code: string, message = "") =>
	expect.objectContaining({ code, message: expect.stringContaining(message) });

/** The ID of a function in a message, which is not that of the message. */
const FUNCTION_ID = /"id":"(\w+)"(?=,"(?:name|args)")/;

/** Nothing limits how long a busy machine needs for a collection. */
const COLLECTION_TIMEOUT_MS = 15_000;
vi.setConfig({ testTimeout: 2 * COLLECTION_TIMEOUT_MS });

/**
 * Gives a harness window a parent of its own, so that the page can tell which
 * of several hosts sent a message, as `event.source` does in a browser.
 */
function separateParent({
	consumerWindow,
	hostWindow,
	consumerOrigin,
}: IframeIntegrationHarness) {
	const { postMessage } = consumerWindow;
	const parent = { postMessage, closed: false };
	Object.defineProperty(hostWindow, "parent", {
		configurable: true,
		value: parent,
	});
	hostWindow.postMessage = ((data: unknown, targetOrigin: string) => {
		if (targetOrigin !== hostWindow.location.origin) return;
		queueMicrotask(() =>
			hostWindow.dispatchEvent(
				new hostWindow.MessageEvent("message", {
					data,
					origin: consumerOrigin,
					source: parent as unknown as Window,
				}),
			),
		);
	}) as Window["postMessage"];
}

type Library = typeof import("@/index");

const defineWidget = ({ create, prop }: Library) =>
	create({
		tag: "peer-functions",
		peers: "same-origin",
		url: "https://host.example.com/widget",
		exports: prop.object({
			run: prop.function.unchecked(),
			subscribe: prop
				.function({
					args: [
						prop.function({ args: [prop.number()], returns: prop.string() }),
					],
					returns: prop.function({ args: [] }),
				})
				.optional(),
		}),
	});

const Widget = defineWidget(library);

/**
 * Starts the host of a widget. Each window loads its own copy of the library,
 * as in a browser: one copy can run only one host.
 */
async function startHost(
	harness: IframeIntegrationHarness,
	iframe: HTMLIFrameElement,
): Promise<Host> {
	harness.attachHostToIframe(iframe);
	vi.resetModules();
	const hostLibrary = await import("@/index");
	const host = requireValue(
		harness.withHostGlobals(() =>
			hostLibrary.initHost(defineWidget(hostLibrary), {
				consumerOrigins: harness.consumerOrigin,
			}),
		),
	) as Host;
	onTestFinished(() => harness.withHostGlobals(() => host.destroy()));
	await host.ready;
	return host;
}

/** Renders one widget with these exports. */
async function renderWidget(exports: Record<string, unknown>) {
	const harness = createIframeIntegrationHarness();
	separateParent(harness);
	const instance = Widget();
	const container = document.createElement("div");
	document.body.append(container);
	const rendered = instance.render(container);
	const iframe = await harness.waitForIframe(container);
	const host = await startHost(harness, iframe);
	await rendered;
	await host.export(exports as never);
	return { harness, instance, host, iframe };
}

async function readPeer(host: Host, uid: string) {
	const peers = await host.getPeerInstances();
	return requireValue(peers.find((peer) => peer.uid === uid)).exports as Record<
		"run" | "subscribe",
		Call
	>;
}

/** Two widgets; `call` is `alice` calling the `run` that `bob` exports. */
async function connect(
	run: (...args: never[]) => unknown,
	exports: Record<string, unknown> = {},
) {
	const alice = await renderWidget({ run: () => undefined });
	const bob = await renderWidget({ run, ...exports });
	const peer = await readPeer(alice.host, bob.instance.uid);
	return { alice, bob, peer, call: peer.run };
}

/** Creates a function that only the returned weak reference knows about. */
function weakFunction<T>(use: (fn: () => string) => T) {
	const fn = () => "called";
	return { ref: new WeakRef(fn), used: use(fn) };
}

const expectCollected = (ref: WeakRef<() => string> | undefined) =>
	vi.waitFor(async () => {
		await collectGarbage();
		expect(requireValue(ref).deref()).toBeUndefined();
	}, COLLECTION_TIMEOUT_MS);

describe("functions between peers", () => {
	it("arrive callable in arguments and results, at any depth", async () => {
		const { call } = await connect(async (input: { on: { done: Call } }) => {
			const answer = await input.on.done(new Date(5), () => "nested");
			return { answer, stop: [() => /stopped/g] };
		});
		const done = vi.fn(async (at: Date, inner: Call) => [at, await inner()]);
		const result = (await call({ on: { done } })) as {
			answer: unknown;
			stop: [Call];
		};
		expect(result.answer).toEqual([new Date(5), "nested"]);
		await expect(result.stop[0]()).resolves.toEqual(/stopped/g);
	});

	it("keep the checks that the exporting component declares", async () => {
		let listener: Call | undefined;
		const stopped = vi.fn();
		const { peer } = await connect(() => undefined, {
			subscribe: (next: Call) => {
				listener = next;
				return stopped;
			},
		});
		const next = vi.fn((count: number): unknown => `got ${count}`);
		const stop = (await peer.subscribe(next)) as Call;
		await expect(listener?.(1)).resolves.toBe("got 1");
		await expect(listener?.("one")).rejects.toEqual(
			failure("VALIDATION", "args.0: Expected number"),
		);
		next.mockReturnValue(2);
		await expect(listener?.(1)).rejects.toEqual(failure("VALIDATION"));
		await expect(peer.subscribe("no function")).rejects.toEqual(
			failure("VALIDATION", "args.0: Expected function"),
		);
		await stop();
		expect(stopped).toHaveBeenCalledOnce();
	});

	it("reject a class instance without fields in arguments and results", async () => {
		class Money {
			#amount = 5;
			get amount() {
				return this.#amount;
			}
		}
		const run = vi.fn((make: boolean) => (make ? [new Money()] : "ran"));
		const { call } = await connect(run);
		await expect(call({ price: new Money() })).rejects.toEqual(
			failure("VALIDATION", "price: a class instance without enumerable"),
		);
		expect(run).not.toHaveBeenCalled();
		await expect(call(true)).rejects.toEqual(
			failure("VALIDATION", "0: a class instance without enumerable"),
		);
		await expect(call(false)).resolves.toBe("ran");
	});

	it("arrive as the same function each time", async () => {
		const received: unknown[] = [];
		const { call } = await connect((fn: unknown) => {
			received.push(fn);
			return fn;
		});
		const fn = () => 1;
		const results = [await call(fn), await call(fn)];
		expect(received[1]).toBe(received[0]);
		expect(results[1]).toBe(results[0]);
	});

	it("keep the name and code of an error that they throw", async () => {
		const { call } = await connect((fn: Call) => fn());
		const error = Object.assign(new RangeError("Too much"), { code: "limit" });
		await expect(
			call(() => {
				throw error;
			}),
		).rejects.toMatchObject({
			message: "Too much",
			cause: { name: "RangeError", code: "limit" },
		});
	});

	it("can only be called by the peer that got them", async () => {
		const { bob, call } = await connect(() => undefined);
		const ids: string[] = [];
		const { postMessage } = bob.harness.hostWindow;
		bob.harness.hostWindow.postMessage = ((data: string, origin: string) => {
			const [, id] = data.match(FUNCTION_ID) ?? [];
			if (id) ids.push(id);
			postMessage(data, origin);
		}) as Window["postMessage"];
		const secret = vi.fn();
		await call(secret);
		expect(ids).toHaveLength(1);

		// A third widget that somehow knows the ID asks the page for it, in place
		// of the method it may call.
		const carol = await renderWidget({ run: () => undefined });
		const peer = await readPeer(carol.host, bob.instance.uid);
		const { parent } = carol.harness.hostWindow;
		const send = parent.postMessage;
		const swap = vi.fn((data: string, origin: string) =>
			send(data.replace(FUNCTION_ID, `"id":"${ids[0]}"`), origin),
		);
		parent.postMessage = swap as unknown as Window["postMessage"];
		await expect(peer.run()).rejects.toEqual(failure("CLOSED", "not found"));
		expect(swap.mock.calls[0]?.[0]).toMatch(FUNCTION_ID);
		expect(secret).not.toHaveBeenCalled();
	});
});

describe("promises between peers", () => {
	it("settle in both directions, with functions in their values", async () => {
		const received: Promise<unknown>[] = [];
		const { call } = await connect((later: Promise<unknown>) => {
			received.push(later);
			return { later: Promise.resolve({ run: () => "bob's" }) };
		});
		const { later } = (await call(
			Promise.resolve({ run: () => "alice's" }),
		)) as {
			later: Promise<{ run: Call }>;
		};
		const fromAlice = (await received[0]) as { run: Call };
		await expect(fromAlice.run()).resolves.toBe("alice's");
		await expect((await later).run()).resolves.toBe("bob's");

		await call(Promise.reject(Object.assign(new Error("no"), { code: 5 })));
		await expect(received[1]).rejects.toMatchObject({
			message: "no",
			cause: { name: "Error", code: 5 },
		});
	});
});

describe("how long they live", () => {
	it("as long as the other widget holds them, and no longer", async () => {
		let held: Call | undefined;
		const { call } = await connect((fn: Call) => {
			held = fn;
		});
		const { ref, used } = weakFunction((fn) => call(fn));
		await used;
		await collectGarbage();
		await expect(held?.()).resolves.toBe("called");
		held = undefined;
		await expectCollected(ref);
	});

	it("the same for a function in a result", async () => {
		const refs: WeakRef<() => string>[] = [];
		const { call } = await connect(() => {
			const { ref, used } = weakFunction((fn) => fn);
			refs.push(ref);
			return used;
		});
		let held: Call | undefined = (await call()) as Call;
		await collectGarbage();
		await expect(held()).resolves.toBe("called");
		held = undefined;
		await expectCollected(refs[0]);
	});

	it("at most 100,000 from one widget, without touching another's share", async () => {
		const held: Call[] = [];
		const { bob, call } = await connect((fns: Call[]) => {
			for (const fn of fns) held.push(fn);
		});
		const batch = (length: number) =>
			Array.from({ length }, (_, index) => () => index);
		await call(batch(100_000));
		await expect(call(batch(1))).rejects.toEqual(failure("CAPACITY", "100000"));
		await expect(held[99_999]?.()).resolves.toBe(99_999);

		const carol = await renderWidget({ run: () => undefined });
		const peer = await readPeer(carol.host, bob.instance.uid);
		await peer.run(batch(1));
		await expect(held[100_000]?.()).resolves.toBe(0);
		await (bob.instance.exports as unknown as { run: Call }).run(batch(1));
		await expect(held[100_001]?.()).resolves.toBe(0);
	}, 60_000);
});

describe("the end of a session", () => {
	const never = () => new Promise(() => {});

	/** Each widget holds a function, an open call and a promise of the other. */
	async function open() {
		const inBob: {
			fn?: Call;
			call?: Promise<unknown>;
			later?: Promise<unknown>;
		} = {};
		const { alice, bob, call } = await connect(
			(fn: Call, later: Promise<unknown>) => {
				Object.assign(inBob, { fn, call: fn(), later });
				for (const promise of [inBob.call, later])
					promise?.catch(() => undefined);
				return { fn: never, later: never() };
			},
		);
		const { fn, later } = (await call(never, never())) as {
			fn: Call;
			later: Promise<unknown>;
		};
		const inAlice = { fn, call: fn(), later };
		inAlice.call.catch(() => undefined);
		return { alice, bob, inAlice, inBob: inBob as typeof inAlice };
	}

	const expectClosed = async ({
		fn,
		call,
		later,
	}: Awaited<ReturnType<typeof open>>["inAlice"]) => {
		await expect(call).rejects.toEqual(failure("CLOSED"));
		await expect(later).rejects.toEqual(failure("CLOSED"));
		await expect(fn()).rejects.toEqual(failure("CLOSED"));
	};

	it.each(["alice", "bob"] as const)(
		"settles everything when %s closes",
		async (closing) => {
			const { inAlice, inBob, ...widgets } = await open();
			await widgets[closing].instance.close();
			await expectClosed(closing === "alice" ? inBob : inAlice);
		},
	);

	it.each(["alice", "bob"] as const)(
		"settles everything when the host of %s is destroyed",
		async (closing) => {
			const { inAlice, inBob, ...widgets } = await open();
			const { harness, host } = widgets[closing];
			harness.withHostGlobals(() => host.destroy());
			await expectClosed(inAlice);
			await expectClosed(inBob);
		},
	);

	it.each(["alice", "bob"] as const)(
		"settles everything when %s reloads without a goodbye, and works again",
		async (reloading) => {
			const { inAlice, inBob, ...widgets } = await open();
			const { harness, iframe } = widgets[reloading];
			harness.withHostGlobals(() => {
				// The old document disappears; the new one starts in the same window.
				vi.spyOn(
					harness.hostWindow.parent,
					"postMessage",
				).mockImplementationOnce(() => undefined);
				widgets[reloading].host.destroy();
			});
			harness.attachHostToIframe(iframe);
			const next = harness.bootstrapHost(Widget) as Host;
			await next.ready;
			await expectClosed(reloading === "alice" ? inBob : inAlice);

			const run = (fn: Call) => fn("again");
			await next.export({ run });
			await widgets.bob.host.export({ run }).catch(() => undefined);
			const caller = reloading === "alice" ? next : widgets.alice.host;
			const peer = await readPeer(caller, widgets.bob.instance.uid);
			await expect(peer.run((text: unknown) => text)).resolves.toBe("again");
		},
	);

	it("keeps nothing of a closed widget in its peer", async () => {
		const held: Call[] = [];
		const { alice, call } = await connect((fn: Call) => void held.push(fn));
		const { ref, used } = weakFunction((fn) => call(fn));
		await used;
		await alice.instance.close();
		// The browser discards the window with its iframe.
		alice.harness.withHostGlobals(() => alice.host.destroy());
		await expect(held[0]?.()).rejects.toEqual(failure("CLOSED"));
		await expectCollected(ref);
	});
});
