import { expect, type Frame, type Page, test } from "@playwright/test";
import type { ComponentInstance } from "@/types";
import { closeServers } from "./servers";
import { startWidgetServers, widgetDocument } from "./widget-fixture";

/** Dates and functions in the arguments and results of calls between sites. */

type AnyFunction = (...args: never[]) => unknown;

/** What the consumer page keeps between `page.evaluate` calls. */
interface PageState {
	instance: ComponentInstance;
	/** Functions the host passed to a call. */
	listeners: Set<(at: Date) => Promise<string>>;
	/** The functions this page returned to the host. */
	returned: WeakRef<AnyFunction>[];
}

interface Subscription {
	since: Date;
	unsubscribe(listener: AnyFunction): Promise<void>;
}

/** What the host page puts on `window`. */
interface HostState {
	subscribe(options: {
		from: Date;
		listener: AnyFunction;
	}): Promise<Subscription>;
	held?: Subscription | undefined;
	listener?: AnyFunction | undefined;
	sent?: WeakRef<AnyFunction>;
}

declare const window: Window &
	typeof globalThis & { calls: PageState; host: HostState };

const HOST = `<!doctype html><script type="module">
	import {initHost, prop} from "/library.js";
	const listener = prop.function({args: [prop.date()], returns: prop.string()});
	const host = initHost({
		props: {subscribe: prop.function({
			args: [prop.object({from: prop.date(), listener})],
			returns: prop.object({
				since: prop.date(),
				unsubscribe: prop.function({args: [listener]}),
			}),
		})},
		consumerOrigins: "*",
	});
	const {subscribe} = await host.ready;
	await host.export({
		schedule: async (at, run) => {
			const answer = await run(at);
			return {at: new Date(at.getTime() + 1), cancel: () => "cancelled " + answer};
		},
	});
	window.host = {subscribe};
</script>`;

let consumerOrigin: string;
let hostOrigin: string;

test.beforeAll(async () => {
	({ consumerOrigin, hostOrigin } = await startWidgetServers(
		'<!doctype html><button id="open">Open</button><div id="mount"></div>',
		{ "/": (_req, res) => res.end(HOST) },
	));
});

test.afterAll(closeServers);

/** Renders the widget and returns its document once the host has started. */
async function renderWidget(
	page: Page,
	context: "iframe" | "popup",
): Promise<Frame> {
	await page.goto(consumerOrigin);
	await page.evaluate(
		async ({ hostOrigin, context }) => {
			const libraryUrl = "/library.js";
			const { create, prop }: typeof import("../../src/index") = await import(
				libraryUrl
			);
			const listener = prop.function({
				args: [prop.date()],
				returns: prop.string(),
			});
			const listeners: PageState["listeners"] = new Set();
			const returned: PageState["returned"] = [];
			const instance = create({
				tag: "browser-call-values",
				url: hostOrigin,
				context,
				props: {
					subscribe: prop.function({
						args: [prop.object({ from: prop.date(), listener })],
						returns: prop.object({
							since: prop.date(),
							unsubscribe: prop.function({ args: [listener] }),
						}),
					}),
				},
				exports: prop.object({
					schedule: prop.function({
						args: [prop.date(), listener],
						returns: prop.object({
							at: prop.date(),
							cancel: prop.function({ args: [], returns: prop.string() }),
						}),
					}),
				}),
			})({
				subscribe: ({ from, listener }) => {
					listeners.add(listener);
					const unsubscribe = (old: typeof listener) => {
						listeners.delete(old);
					};
					returned.push(new WeakRef(unsubscribe));
					return { since: from, unsubscribe };
				},
			});
			window.calls = {
				instance: instance as unknown as ComponentInstance,
				listeners,
				returned,
			};
			document
				.querySelector("#open")
				?.addEventListener("click", () => void instance.render("#mount"));
		},
		{ hostOrigin, context },
	);
	await page.click("#open");
	const host = await widgetDocument(page, hostOrigin);
	await host.waitForFunction(() => window.host !== undefined);
	await page.waitForFunction(() => window.calls.instance.exports !== undefined);
	return host;
}

for (const context of ["iframe", "popup"] as const) {
	test(`${context}: a Date and a function cross in arguments and results`, async ({
		page,
	}) => {
		const host = await renderWidget(page, context);

		const subscribed = await host.evaluate(async () => {
			const listener = (at: Date) =>
				`${at instanceof Date} ${at.toISOString()}`;
			const { since, unsubscribe } = await window.host.subscribe({
				from: new Date(0),
				listener,
			});
			window.host.held = { since, unsubscribe };
			window.host.listener = listener;
			return [since instanceof Date, since.getTime()];
		});
		expect(subscribed).toEqual([true, 0]);
		// The page calls the host's listener with a Date of its own.
		expect(
			await page.evaluate(() =>
				Promise.all(
					[...window.calls.listeners].map((next) => next(new Date(1))),
				),
			),
		).toEqual(["true 1970-01-01T00:00:00.001Z"]);
		// The host passes the same listener again, and the page finds it.
		await host.evaluate(() =>
			window.host.held?.unsubscribe(window.host.listener as AnyFunction),
		);
		expect(await page.evaluate(() => window.calls.listeners.size)).toBe(0);

		// The same through an exported method, called by the page.
		expect(
			await page.evaluate(async () => {
				const { schedule } = window.calls.instance.exports as {
					schedule(
						at: Date,
						run: (at: Date) => string,
					): Promise<{ at: Date; cancel(): Promise<string> }>;
				};
				const { at, cancel } = await schedule(new Date(5), (at) =>
					String(at.getTime()),
				);
				return [at instanceof Date, at.getTime(), await cancel()];
			}),
		).toEqual([true, 6, "cancelled 5"]);
	});
}

test("a function lives while the other window holds it, and is then collected", async ({
	page,
}) => {
	const host = await renderWidget(page, "iframe");
	await host.evaluate(async () => {
		const listener = () => "called";
		window.host.sent = new WeakRef(listener);
		window.host.held = await window.host.subscribe({
			from: new Date(0),
			listener,
		});
	});
	const alive = async () => {
		await page.requestGC();
		return [
			await host.evaluate(() => window.host.sent?.deref() !== undefined),
			await page.evaluate(
				() => window.calls.returned[0]?.deref() !== undefined,
			),
		];
	};
	// Only the other window's copy holds each function now.
	for (let pass = 0; pass < 3; pass++)
		expect(await alive()).toEqual([true, true]);
	expect(
		await page.evaluate(() =>
			Promise.all([...window.calls.listeners].map((next) => next(new Date()))),
		),
	).toEqual(["called"]);

	await page.evaluate(() => window.calls.listeners.clear());
	await host.evaluate(() => {
		window.host.held = undefined;
	});
	await expect.poll(alive).toEqual([false, false]);
});

test("a browser object that JSON cannot see rejects with its name, in every engine", async ({
	page,
}) => {
	await renderWidget(page, "iframe");
	const messages = await page.evaluate(async () => {
		const input = document.createElement("input");
		input.type = "file";
		const algorithm = { name: "AES-GCM", length: 128 };
		const values: Record<string, unknown> = {
			AbortSignal: new AbortController().signal,
			MessagePort: new MessageChannel().port1,
			FileList: input.files,
			ImageData: new ImageData(2, 2),
			Range: document.createRange(),
			CryptoKey: await crypto.subtle.generateKey(algorithm, true, ["encrypt"]),
			CanvasRenderingContext2D: document
				.createElement("canvas")
				.getContext("2d"),
			XMLHttpRequest: new XMLHttpRequest(),
			"Headers Iterator": new Headers({ a: "1" }).entries(),
			"Map Iterator": new Map([["a", 1]]).values(),
			AsyncGenerator: (async function* () {
				yield 1;
			})(),
		};
		const { schedule } = window.calls.instance.exports as unknown as {
			schedule(value: unknown): Promise<unknown>;
		};
		return Promise.all(
			Object.entries(values).map(async ([name, signal]) => {
				const failure = await schedule({ signal }).catch(String);
				return [name, failure] as const;
			}),
		);
	});
	for (const [name, message] of messages) {
		expect(message).toContain("Cannot send a value at args.0.signal");
		// Chromium's ImageData has its pixels as a field, so they are named.
		if (name !== "ImageData") expect(message).toContain(`: ${name} does not`);
	}
	expect(messages).toHaveLength(11);
});

test("an empty browser object crosses when a filled one does, in every engine", async ({
	page,
}) => {
	await renderWidget(page, "iframe");
	const failures = await page.evaluate(async () => {
		const element = document.createElement("div");
		sessionStorage.clear();
		const values: Record<string, unknown> = {
			dataset: element.dataset,
			classList: element.classList,
			sessionStorage,
			// Not in every engine, and empty in a page that nothing embeds.
			ancestorOrigins: location.ancestorOrigins,
		};
		const { schedule } = window.calls.instance.exports as unknown as {
			schedule(at: Date, run: () => string, extra: unknown): Promise<unknown>;
		};
		return Promise.all(
			Object.values(values).map((value) =>
				schedule(new Date(0), () => "sent", value).then(() => null, String),
			),
		);
	});
	expect(failures).toEqual([null, null, null, null]);
});

test("a window rejects with its path, whether it is open, closed or another site's", async ({
	page,
}) => {
	await renderWidget(page, "iframe");
	const messages = await page.evaluate(async (host) => {
		const openFrame = (src: string) =>
			new Promise<HTMLIFrameElement>((resolve) => {
				const frame = document.createElement("iframe");
				frame.onload = () => resolve(frame);
				frame.src = src;
				document.body.append(frame);
			});
		const [own, other, goneOwn, goneOther] = await Promise.all(
			["/", host, "/", host].map(openFrame),
		);
		const values: Record<string, unknown> = {
			"the page's own": window,
			"a frame of the same site": own?.contentWindow,
			"a frame of another site": other?.contentWindow,
			"another site's location": other?.contentWindow?.location,
			"a removed frame of the same site": goneOwn?.contentWindow,
			"a removed frame of another site": goneOther?.contentWindow,
		};
		goneOwn?.remove();
		goneOther?.remove();
		const { schedule } = window.calls.instance.exports as unknown as {
			schedule(value: unknown): Promise<unknown>;
		};
		return Promise.all(
			Object.entries(values).map(async ([name, w]) => {
				const failure = await schedule({ w }).catch(String);
				return [name, failure] as const;
			}),
		);
	}, `${hostOrigin}/blank`);
	for (const [name, message] of messages) {
		const kind = name.includes("another") ? "another site's window" : "Window";
		expect(message, name).toContain(
			`Cannot send a value at args.0.w: ${kind} does not survive JSON`,
		);
	}
	expect(messages).toHaveLength(6);
});
