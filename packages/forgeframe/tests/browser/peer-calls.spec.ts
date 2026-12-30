import { expect, type Frame, type Page, test } from "@playwright/test";
import type { ComponentInstance } from "@/types";
import { hostFrame } from "./host-frame";
import { closeServers } from "./servers";
import { startWidgetServers } from "./widget-fixture";

/**
 * Calls between two widgets of different sites, relayed by the page of a
 * third: what crosses in them, how long it lives, and how it ends.
 */

type Call = (...args: unknown[]) => Promise<unknown>;

declare const window: Window &
	typeof globalThis & {
		alice: ComponentInstance;
		bob: ComponentInstance;
		/** In a widget: finds the exports of the other one. */
		findPeer(): Promise<{ echo: Call; keep: Call }>;
		/** What the other widget passed to `keep`. */
		kept: unknown[];
		peer: { echo: Call; keep: Call };
		sent: WeakRef<object>;
		outcomes: Record<string, Promise<unknown>>;
		unhandled: string[];
	};

const LOG_UNHANDLED = `
	window.unhandled = [];
	addEventListener("unhandledrejection", (event) => window.unhandled.push(String(event.reason)));`;

const HOST = `
	import {initHost} from "/library.js";
	${LOG_UNHANDLED}
	const host = initHost({props: "unchecked", consumerOrigins: "*"});
	await host.ready;
	window.kept = [];
	await host.export({
		echo: (value) => value,
		keep: (...values) => void window.kept.push(...values),
	});
	window.findPeer = async () => {
		const peers = await host.getPeerInstances({allTags: true});
		return peers.find((peer) => peer.exports)?.exports;
	};`;

const CONSUMER = `<!doctype html><div id="alice"></div><div id="bob"></div><div id="other"></div>
	<script>${LOG_UNHANDLED}</script>`;

let consumerOrigin: string;
/** One site for each widget. */
const hostOrigins: string[] = [];

test.beforeAll(async () => {
	const hostRoutes = {
		"/widget": (_req: unknown, res: { end(body: string): void }) =>
			res.end(`<!doctype html><script type="module">${HOST}</script>`),
	};
	const servers = await startWidgetServers(CONSUMER, hostRoutes);
	const others = await startWidgetServers("", hostRoutes);
	consumerOrigin = servers.consumerOrigin;
	hostOrigins.push(servers.hostOrigin, others.hostOrigin);
});

test.afterAll(closeServers);

/** Renders both widgets; `alice` has found the exports of `bob`. */
async function render(page: Page): Promise<{ alice: Frame; bob: Frame }> {
	await page.goto(consumerOrigin);
	await page.evaluate(async (origins) => {
		const libraryUrl = "/library.js";
		const { create } = await import(libraryUrl);
		for (const [index, name] of (["alice", "bob"] as const).entries()) {
			window[name] = create({
				tag: `peer-${name}`,
				url: `${origins[index]}/widget`,
				peers: origins,
			})();
			await window[name].render(`#${name}`);
		}
	}, hostOrigins);
	const [alice, bob] = await Promise.all([
		widget(page, "alice"),
		widget(page, "bob"),
	]);
	await findPeer(alice);
	return { alice, bob };
}

/** The current frame of a widget, once its host has started. */
async function widget(page: Page, name: "alice" | "bob"): Promise<Frame> {
	const frame = await hostFrame(
		page,
		hostOrigins[name === "alice" ? 0 : 1] ?? "",
	);
	await frame.waitForFunction(() => window.findPeer !== undefined);
	return frame;
}

/** Finds the other widget's exports, which can still be on their way. */
async function findPeer(frame: Frame): Promise<void> {
	await expect
		.poll(() =>
			frame.evaluate(async () => {
				window.peer = (await window.findPeer()) as typeof window.peer;
				return window.peer !== undefined;
			}),
		)
		.toBe(true);
}

test("every kind of value crosses in one call, in both directions", async ({
	page,
}) => {
	const { alice, bob } = await render(page);
	/** What a window finds in the value, wherever it came from. */
	const describeValue = `(async ({at, error, pattern, run, later, broken, twice, plain}) => {
		const failure = await broken.catch((error) => error);
		const {at: innerAt, run: innerRun, error: innerError} = await later;
		return {
			at: at instanceof Date && at.toISOString(),
			error: error instanceof Error && [error.message, error.cause],
			pattern: pattern instanceof RegExp && String(pattern),
			run: String(await run({pattern: /arg/i, back: async () => "back"})),
			broken: failure instanceof Error && [failure.message, failure.cause],
			later: [innerAt.getTime(), await innerRun(), innerError.message],
			same: twice[0] === later && twice[1] === run,
			plain,
		};
	})`;
	const makeValue = `(() => {
		const run = async ({pattern, back}) => [pattern.source, pattern.flags, await back()];
		const later = Promise.resolve({at: new Date(7), run: () => "inner", error: new Error("in a promise")});
		return {
			at: new Date(0),
			error: Object.assign(new TypeError("bad"), {code: "E_BAD"}),
			pattern: /a\\/b/gu,
			run, later, twice: [later, run],
			broken: Promise.reject(new RangeError("no")),
			plain: {name: "Error", message: "only data"},
		};
	})()`;
	const expected = {
		at: "1970-01-01T00:00:00.000Z",
		error: ["bad", { name: "TypeError", code: "E_BAD" }],
		pattern: "/a\\/b/gu",
		run: "arg,i,back",
		broken: ["no", { name: "RangeError" }],
		later: [7, "inner", "in a promise"],
		same: true,
		plain: { name: "Error", message: "only data" },
	};
	await alice.evaluate(`window.peer.keep(${makeValue})`);
	expect(await bob.evaluate(`${describeValue}(window.kept[0])`)).toEqual(
		expected,
	);
	expect(
		await alice.evaluate(
			`window.peer.echo(${makeValue}).then(${describeValue})`,
		),
	).toEqual(expected);
	for (const side of [page, alice, bob])
		expect(await side.evaluate(() => window.unhandled)).toEqual([]);
});

test("a function lives while the other widget holds it, and is then collected", async ({
	page,
}) => {
	const { alice, bob } = await render(page);
	await alice.evaluate(async () => {
		const listener = () => "called";
		window.sent = new WeakRef(listener);
		await window.peer.keep(listener);
	});
	const isAlive = async () => {
		await page.requestGC();
		return alice.evaluate(() => window.sent.deref() !== undefined);
	};
	for (let pass = 0; pass < 3; pass++) expect(await isAlive()).toBe(true);
	expect(await bob.evaluate(() => (window.kept[0] as Call)())).toBe("called");
	await bob.evaluate(() => {
		window.kept.length = 0;
	});
	await expect.poll(isAlive).toBe(false);
});

for (const [name, change] of [
	["alice", "closes"],
	["alice", "reloads"],
	["alice", "is moved"],
	["bob", "closes"],
	["bob", "reloads"],
	["bob", "is moved"],
] as const)
	test(`open calls and promises reject when ${name} ${change}, and a widget that is still there works again`, async ({
		page,
	}) => {
		const { alice, bob } = await render(page);
		// Each widget has a function of the other, a call to it, and a promise.
		await alice.evaluate(async () => {
			const never = () => new Promise(() => {});
			await window.peer.keep(never, never());
			window.kept = [
				window.peer.echo(never),
				window.peer.echo({ later: never() }),
			];
			const [run, holder] = (await Promise.all(window.kept)) as [
				Call,
				{ later: Promise<unknown> },
			];
			window.kept = [run, holder.later];
		});
		const [ending, other] = name === "alice" ? [alice, bob] : [bob, alice];
		await other.evaluate(() => {
			const [run, later] = window.kept as [Call, Promise<unknown>];
			const code = (error: { code: string }) => error.code;
			window.outcomes = {
				call: run().catch(code),
				later: later.catch(code),
			};
		});
		// The peer that calls also waits for an answer of a method.
		await page.evaluate(
			async ({ name, change }) => {
				if (change === "closes") return window[name].close();
				const iframe = document.querySelector<HTMLIFrameElement>(
					`#${name} iframe`,
				);
				if (!iframe) throw new Error("no iframe");
				if (change === "reloads") iframe.src = `${iframe.src}`;
				else document.querySelector("#other")?.append(iframe);
			},
			{ name, change },
		);
		expect(
			await other.evaluate(async () => {
				const { call, later } = window.outcomes;
				const [run] = window.kept as [Call];
				return [
					await call,
					await later,
					await run().catch((error: { code: string }) => error.code),
				];
			}),
		).toEqual(["CLOSED", "CLOSED", "CLOSED"]);
		if (change === "closes") return;

		await expect
			.poll(
				async () => {
					const caller = await widget(page, "alice");
					return caller.evaluate(async () => {
						const peer = await window.findPeer();
						const run = (await peer?.echo(() => "again")) as Call | undefined;
						return run?.();
					});
				},
				{ message: `${name} after it ${change}` },
			)
			.toBe("again");
		expect(ending).toBeDefined();
	});

test("memory goes back down after a long session of calls", async ({
	page,
	browserName,
}) => {
	test.skip(
		browserName !== "chromium",
		"Only Chromium reports the size of the heap; the collection test above runs in every engine",
	);
	test.setTimeout(120_000);
	const { alice } = await render(page);
	const session = await page.context().newCDPSession(page);
	const readHeap = async () =>
		(await session.send("Runtime.getHeapUsage")).usedSize;
	/** What stays in use after a collection, once the releases have crossed. */
	const settle = async () => {
		let lowest = Number.POSITIVE_INFINITY;
		for (let pass = 0; pass < 10; pass++) {
			await page.requestGC();
			await page.waitForTimeout(50);
			lowest = Math.min(lowest, await readHeap());
		}
		return lowest;
	};
	/** Each call sends a function and a promise, and gets both back. */
	const call = (count: number) =>
		alice.evaluate(async (count) => {
			for (let index = 0; index < count; index++) {
				const data = Array.from({ length: 200 }, () => index);
				const { run, later } = (await window.peer.echo({
					run: () => data,
					later: Promise.resolve(data),
				})) as { run: Call; later: Promise<number[]> };
				await run();
				await later;
			}
		}, count);

	// The first calls fill what ForgeFrame keeps of recent messages.
	await call(4_000);
	const before = await settle();
	await call(4_000);
	const during = await readHeap();
	const after = await settle();
	const text = `${before} bytes before, ${during} during, ${after} after`;
	test.info().annotations.push({ type: "heap", description: text });
	expect(during - before, text).toBeGreaterThan(5_000_000);
	expect(after - before, text).toBeLessThan(200_000);
});
