import { expect, type Page, test } from "@playwright/test";
import { closeServers } from "./servers";
import {
	defineWidget,
	expectNothingLeft,
	expectUsable,
	hostPage,
	renderWidget,
	startWidgetServers,
	type WidgetPage,
	widgetDocument,
} from "./widget-fixture";

/**
 * Visitors who click twice, close at once, or change something before the
 * widget is ready. The consumer page counts its timers and its listeners on
 * `window` and `document`, so a test can show that none is left.
 */

type Leftovers = {
	timers: Map<number, string>;
	listeners: { name: string; listener: unknown }[];
};
declare const window: Window &
	typeof globalThis & { widget: WidgetPage; leftovers: Leftovers };

const CONTEXTS = ["iframe", "popup"] as const;

let consumerOrigin: string;
let hostOrigin: string;

test.beforeAll(async () => {
	({ consumerOrigin, hostOrigin } = await startWidgetServers(
		'<!doctype html><button id="open">Open</button><div id="mount"></div>',
		{
			// Long enough for the second click to arrive before the widget.
			"/slow": (_req, res) => {
				setTimeout(() => res.end(hostPage()), 400);
			},
			"/silent": (_req, res) => {
				res.end("<!doctype html><p>No host starts here</p>");
			},
			"/before-init": (_req, res) => {
				res.end(
					hostPage(`<script type="module">
					import {initHost} from "/library.js";
					window.host = initHost({props:{}, consumerOrigins:"*", autoInit:false});
					</script>`),
				);
			},
		},
	));
});

test.afterAll(closeServers);

/** Records what the library starts and has not stopped. */
function trackLeftovers(): void {
	const timers: Leftovers["timers"] = new Map();
	const listeners: Leftovers["listeners"] = [];
	window.leftovers = { timers, listeners };
	// Tests run code in the page too, but not from a file.
	const isFromLibrary = () =>
		/https?:\/\/[^/]+\/[^:]+\.js/.test(new Error().stack ?? "");

	const { setTimeout: start, clearTimeout: stop } = window;
	window.setTimeout = ((run: () => void, delay?: number) => {
		const id = start(() => {
			timers.delete(id);
			run();
		}, delay);
		if (isFromLibrary()) timers.set(id, `${delay} ms`);
		return id;
	}) as typeof window.setTimeout;
	window.clearTimeout = (id) => {
		timers.delete(Number(id));
		stop(id);
	};
	for (const target of [window, document]) {
		const { addEventListener: add, removeEventListener: remove } = target;
		const nameOf = (type: string) =>
			`${target === window ? "window" : "document"} ${type}`;
		target.addEventListener = (
			type: string,
			listener: EventListener,
			options?: boolean,
		) => {
			if (isFromLibrary()) listeners.push({ name: nameOf(type), listener });
			add.call(target, type, listener, options);
		};
		target.removeEventListener = (
			type: string,
			listener: EventListener,
			options?: boolean,
		) => {
			const index = listeners.findIndex(
				(entry) => entry.name === nameOf(type) && entry.listener === listener,
			);
			if (index >= 0) listeners.splice(index, 1);
			remove.call(target, type, listener, options);
		};
	}
}

const readLeftovers = (page: Page) =>
	page.evaluate(() => ({
		timers: [...window.leftovers.timers.values()],
		listeners: window.leftovers.listeners.map(({ name }) => name),
	}));

for (const context of CONTEXTS) {
	test(`a double-click opens one ${context}, and a later click reports it is open`, async ({
		page,
	}) => {
		await page.goto(consumerOrigin);
		await defineWidget(page, hostOrigin, { path: "/slow", context });
		await page.evaluate(() => {
			const outcomes: Promise<string>[] = [];
			Object.assign(window, { outcomes });
			document.querySelector("#open")?.addEventListener("click", () => {
				outcomes.push(
					window.widget.instance.render("#mount").then(
						() => "rendered",
						(error: { code: string }) => error.code,
					),
				);
			});
		});
		const outcomes = () =>
			page.evaluate(() =>
				Promise.all(
					(window as unknown as { outcomes: Promise<string>[] }).outcomes,
				),
			);
		const button = page.locator("#open");
		// Dispatched together, because the first click puts a popup in front.
		await button.evaluate((element: HTMLElement) => {
			element.click();
		});
		await button.evaluate((element: HTMLElement) => {
			element.click();
		});
		expect(await outcomes()).toEqual(["rendered", "rendered"]);
		await expectUsable(page, hostOrigin, "first");
		await button.click();
		expect(await outcomes()).toEqual(["rendered", "rendered", "VALIDATION"]);

		expect(await page.evaluate(() => window.widget.events)).toEqual([
			"render",
			"rendered",
		]);
		await expect(page.locator("iframe")).toHaveCount(
			context === "iframe" ? 1 : 0,
		);
		expect(page.context().pages()).toHaveLength(context === "popup" ? 2 : 1);
	});

	test(`opening and closing the ${context} quickly leaves only the last one`, async ({
		page,
	}) => {
		await page.addInitScript(trackLeftovers);
		await page.goto(consumerOrigin);
		await defineWidget(page, hostOrigin, { context });
		const before = await readLeftovers(page);
		const outcomes = await page.evaluate(async () => {
			const { widget } = window;
			const outcomes: Promise<string>[] = [];
			// Closed between 0 and 105 ms after opening, so at different stages.
			for (let wait = 0; wait < 120; wait += 15) {
				const instance = widget.createInstance();
				outcomes.push(
					instance.render("#mount").then(
						() => "rendered",
						(error: { code: string }) => error.code,
					),
				);
				await new Promise((resolve) => setTimeout(resolve, wait));
				await instance.close();
			}
			return Promise.all(outcomes);
		});
		// A fast machine can finish one of the later renders before its close.
		expect(outcomes.slice(0, 3)).toEqual(Array(3).fill("CANCELLED"));
		expect(await renderWidget(page)).toBe("rendered");
		await expectUsable(page, hostOrigin, "first");
		expect(await page.evaluate(() => window.widget.countInstances())).toBe(1);
		await expect(page.locator("iframe")).toHaveCount(
			context === "iframe" ? 1 : 0,
		);
		await expect
			.poll(() => page.context().pages().length)
			.toBe(context === "popup" ? 2 : 1);

		// An open widget needs both, so the count sees what the library starts.
		const open = await readLeftovers(page);
		expect(open.timers.length).toBeGreaterThan(before.timers.length);
		expect(open.listeners.length).toBeGreaterThan(before.listeners.length);
		await page.evaluate(() => window.widget.instance.close());
		await expectNothingLeft(page);
		expect(await readLeftovers(page)).toEqual(before);
	});

	test(`200 updates while the ${context} loads end with the last one, in order`, async ({
		page,
	}) => {
		await page.goto(consumerOrigin);
		await defineWidget(page, hostOrigin, { path: "/slow", context });
		const applied = await page.evaluate(async () => {
			const { instance, events } = window.widget;
			const rendering = instance.render("#mount");
			const applied: number[] = [];
			const updates = Array.from({ length: 200 }, (_, index) =>
				instance
					.updateProps({
						label: `change ${index}`,
						onSave: (value: string) => {
							window.widget.saved.push(`${index}: ${value}`);
						},
					})
					.then(() => applied.push(index)),
			);
			// The condition itself: every update was made while loading.
			if (events.includes("rendered")) throw new Error("Rendered too early");
			await rendering;
			await Promise.all(updates);
			return applied;
		});
		expect(applied).toEqual(Array.from({ length: 200 }, (_, index) => index));
		const widget = await widgetDocument(page, hostOrigin);
		await expect(widget.locator("#label")).toHaveText("change 199");
		const updates = await widget.evaluate(
			() => (window as unknown as { updates: string[] }).updates,
		);
		expect(updates.at(-1)).toBe("change 199");
		await widget.locator("#field").fill("text");
		await widget.locator("#save").click();
		await expect
			.poll(() => page.evaluate(() => window.widget.saved))
			.toEqual(["199: text"]);
	});

	for (const { phase, path = "/", ready } of [
		{ phase: "at once" },
		{ phase: "while its page loads", path: "/slow", ready: "render" },
		{ phase: "while its page starts no host", path: "/silent", ready: "page" },
		{
			phase: "while its host waits to start",
			path: "/before-init",
			ready: "page",
		},
		{ phase: "while it fades in", ready: "init" },
		{ phase: "after it rendered", ready: "rendered" },
	]) {
		test(`closing the ${context} ${phase} settles everything once`, async ({
			page,
		}) => {
			await page.addInitScript(trackLeftovers);
			await page.goto(consumerOrigin);
			await defineWidget(page, hostOrigin, { path, context });
			const before = await readLeftovers(page);
			await page.evaluate((closesAtOnce) => {
				const code = (error: { code: string }) => error.code;
				const { instance } = window.widget;
				const rendering = instance
					.render("#mount")
					.then(() => "rendered", code);
				const updating = instance
					.updateProps({ label: "second" })
					.then(() => "applied", code);
				if (closesAtOnce) void instance.close();
				Object.assign(window, { settled: Promise.all([rendering, updating]) });
			}, phase === "at once");

			if (ready === "page") {
				const widget = await widgetDocument(page, `${hostOrigin}${path}`);
				await widget.waitForLoadState();
			} else if (ready === "init") {
				// The host has its props, which is before the consumer reveals it.
				const widget = await widgetDocument(page, hostOrigin);
				await widget.waitForFunction(
					() => document.querySelector("#label")?.textContent,
				);
			} else if (ready) {
				// Not `waitForFunction()`, which adds listeners of its own.
				await expect
					.poll(() => page.evaluate(() => window.widget.events))
					.toContain(ready);
			}
			// Closed twice, as an impatient visitor does.
			await page.evaluate(() =>
				Promise.all([
					window.widget.instance.close(),
					window.widget.instance.close(),
				]),
			);
			const [render, update] = await page.evaluate(
				() => (window as unknown as { settled: Promise<string[]> }).settled,
			);
			const { events } = await page.evaluate(() => window.widget);
			const finished = events.includes("rendered");
			if (phase === "after it rendered") expect(finished).toBe(true);
			else if (phase !== "while it fades in") expect(finished).toBe(false);
			expect(render).toBe(finished ? "rendered" : "CANCELLED");
			if (!finished && phase !== "while it fades in")
				expect(update).toBe("CLOSED");
			expect(events.filter((name) => name !== "rendered")).toEqual([
				"render",
				"close",
				"closed",
			]);
			await expectNothingLeft(page);
			// The fade timers of a cancelled render may still run out.
			await expect.poll(() => readLeftovers(page)).toEqual(before);
		});
	}
}
