/**
 * Integration tests for a page the browser keeps in its back/forward cache:
 * the `cached` and `restored` events, and work that was open meanwhile.
 *
 * The events are simulated here; `tests/browser/page-cache.spec.ts` uses the
 * real cache.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { MESSAGE_NAME } from "@/constants";
import { create, initHost, prop } from "@/index";
import { collectGarbage } from "../collect-garbage";
import { forgeFrameError } from "../forgeframe-error";
import { createFrameWindow } from "../frame-window";
import {
	createIframeIntegrationHarness,
	createPopupIntegrationHarness,
	dispatchForgeFrameRequest,
} from "./helpers";

const url = "https://host.example.com/widget";
const props = {
	label: prop.string(),
	save: prop.function({ args: [prop.string()], returns: prop.string() }),
	later: prop.function.unchecked<(callback: () => string) => void>(),
};

/** Fires a page transition as the browser does; only a kept page is `persisted`. */
function transition(
	win: Window & typeof globalThis,
	type: "pagehide" | "pageshow",
	persisted = true,
): void {
	win.dispatchEvent(Object.assign(new win.Event(type), { persisted }));
}

/** Waits for a collection, however long a busy machine needs for it. */
const expectCollected = (ref: WeakRef<object>) =>
	vi.waitFor(async () => {
		await collectGarbage();
		expect(ref.deref()).toBeUndefined();
	}, 15_000);

let renders = 0;

async function connect(save: (value: string) => unknown = (value) => value) {
	const harness = createIframeIntegrationHarness();
	const Widget = create({ tag: `page-cache-${renders++}`, url, props });
	const instance = Widget({
		label: "first",
		save: save as (value: string) => string,
		later: () => undefined,
	});
	const { host, hostProps } = await harness.renderHost(instance, Widget);
	const { consumerWindow, hostWindow } = harness;
	const delivery = [consumerWindow, hostWindow].map((win) => ({
		win,
		postMessage: win.postMessage,
	}));
	return {
		harness,
		instance,
		host,
		hostProps,
		/** From here on, messages get lost, as Firefox does while a page is left. */
		loseMessages() {
			for (const { win } of delivery) win.postMessage = () => undefined;
		},
		leave() {
			this.loseMessages();
			transition(consumerWindow, "pagehide");
			transition(hostWindow, "pagehide");
		},
		comeBack({ answering = true } = {}) {
			for (const { win, postMessage } of delivery)
				if (answering) win.postMessage = postMessage;
			transition(hostWindow, "pageshow");
			transition(consumerWindow, "pageshow");
		},
	};
}

it("reports the cache in a render context that only a later release knows", async () => {
	const harness = createIframeIntegrationHarness();
	const Widget = create({ tag: "page-cache-later-context", url });
	const rendering = Widget().render(document.body);
	const iframe = await harness.waitForIframe(document.body);
	harness.attachHostToIframe(iframe);
	const PREFIX = "__forgeframe__";
	const payload = JSON.parse(
		decodeURIComponent(atob(iframe.name.slice(PREFIX.length))),
	) as object;
	harness.hostWindow.name =
		PREFIX +
		btoa(encodeURIComponent(JSON.stringify({ ...payload, context: "dialog" })));
	const cached = vi.fn();
	harness
		.withHostGlobals(() =>
			initHost({ props: "unchecked", consumerOrigins: "*" }),
		)
		?.on("cached", cached);
	await rendering;
	transition(harness.hostWindow, "pagehide");
	expect(cached).toHaveBeenCalledOnce();
});

type Page = Awaited<ReturnType<typeof connect>>;

/** Records the page events of both sides, with their payloads. */
function recordEvents({ instance, host }: Pick<Page, "instance" | "host">) {
	const events: unknown[] = [];
	for (const name of ["cached", "restored"] as const) {
		instance.event.on(name, (data) => void events.push([name, data]));
		host.on(name, (data) => void events.push([`host ${name}`, data]));
	}
	return events;
}

afterEach(() => {
	vi.useRealTimers();
});

describe("back/forward cache events", () => {
	it("tells the instance and the host, and how long the page was kept", async () => {
		const page = await connect();
		const events = recordEvents(page);
		vi.useFakeTimers({ toFake: ["Date"] });

		page.leave();
		expect(events).toEqual([
			["cached", undefined],
			["host cached", undefined],
		]);
		vi.setSystemTime(Date.now() + 90_000);
		page.comeBack();

		expect(events.slice(2)).toEqual([
			["host restored", { cachedMs: 90_000 }],
			["restored", { cachedMs: 90_000 }],
		]);
	});

	it("measures each stay on its own, and never reports a negative time", async () => {
		const page = await connect();
		const events = recordEvents(page);
		vi.useFakeTimers({ toFake: ["Date"] });
		page.leave();
		vi.setSystemTime(Date.now() + 5_000);
		page.comeBack();
		events.length = 0;

		page.leave();
		vi.setSystemTime(Date.now() - 60_000);
		page.comeBack();

		expect(events).toContainEqual(["restored", { cachedMs: 0 }]);
	});

	it("says nothing for a page that loads, reloads or is left for good", async () => {
		const page = await connect();
		const events = recordEvents(page);
		for (const win of [page.harness.consumerWindow, page.harness.hostWindow]) {
			transition(win, "pagehide", false);
			transition(win, "pageshow", false);
		}
		expect(events).toEqual([]);
	});

	it("says nothing before render() or after close()", async () => {
		const page = await connect();
		const events = recordEvents(page);
		const idle = create({ tag: "page-cache-idle", url })();
		idle.event.on("cached", () => void events.push("idle"));

		await page.instance.close();
		page.host.destroy();
		page.leave();
		page.comeBack();

		expect(events).toEqual([]);
	});

	it("says nothing in a popup, which closes when its page is left", async () => {
		const harness = createPopupIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const instance = create({ tag: "page-cache-popup", url })();
		const rendering = instance.render(container, "popup");
		const { host } = await harness.bootstrapPopupHost();
		await rendering;
		const events = recordEvents({ instance, host } as never);
		const closed = vi.fn();
		instance.event.on("close", closed);

		transition(harness.hostWindow, "pagehide");
		transition(harness.hostWindow, "pageshow");
		transition(harness.consumerWindow, "pagehide");

		expect(closed).toHaveBeenCalledOnce();
		expect(events).toEqual([]);
	});
});

describe("work that is open while the page is kept", () => {
	it("delivers a call and an update made while the page is being left", async () => {
		const save = vi.fn((value: string) => `saved ${value}`);
		const page = await connect(save);
		const labels: string[] = [];
		page.host.onProps(({ label }) => void labels.push(label));
		const results: Promise<unknown>[] = [];
		page.host.on("cached", () => {
			results.push(page.hostProps.save("draft"));
		});
		page.instance.event.on("cached", () => {
			results.push(page.instance.updateProps({ label: "second" }));
		});

		page.leave();
		await page.harness.flushMessages();
		expect(save).not.toHaveBeenCalled();
		page.comeBack();

		expect(await Promise.all(results)).toEqual([undefined, "saved draft"]);
		expect(save).toHaveBeenCalledExactlyOnceWith("draft");
		expect(labels).toEqual(["second"]);
	});

	it("delivers a call that was lost just before the page was kept", async () => {
		const save = vi.fn((value: string) => value);
		const page = await connect(save);

		page.loseMessages();
		const result = page.hostProps.save("lost");
		page.leave();
		page.comeBack();

		expect(await result).toBe("lost");
		expect(save).toHaveBeenCalledOnce();
	});

	it("runs a callback once when only its answer was lost", async () => {
		const save = vi.fn((value: string) => {
			page.loseMessages();
			return value;
		});
		const page = await connect(save);

		const result = page.hostProps.save("answered");
		await page.harness.flushMessages();
		page.leave();
		page.comeBack();

		expect(await result).toBe("answered");
		expect(save).toHaveBeenCalledOnce();
	});

	it("rejects a call whose answer is gone, instead of running it again", async () => {
		const save = vi.fn((value: string) => {
			page.loseMessages();
			return value;
		});
		const page = await connect(save);

		// The consumer keeps the last 50 answers, and all 51 are lost.
		const results = Array.from({ length: 51 }, (_, index) =>
			page.hostProps.save(`call ${index}`),
		);
		const settled = Promise.allSettled(results);
		await page.harness.flushMessages();
		page.leave();
		page.comeBack();

		const [first, ...others] = await settled;
		expect(first).toMatchObject({
			reason: forgeFrameError("CLOSED", "may have run"),
		});
		expect(others.every(({ status }) => status === "fulfilled")).toBe(true);
		expect(save).toHaveBeenCalledTimes(51);
	});

	it("keeps waiting for a callback that is still running, without a second run", async () => {
		let finish = (_value: string): void => undefined;
		const save = vi.fn(
			() => new Promise<string>((resolve) => (finish = resolve)),
		);
		const page = await connect(save);
		const result = page.hostProps.save("slow");
		await page.harness.flushMessages();

		page.leave();
		page.comeBack();
		await page.harness.flushMessages();
		finish("done");

		expect(await result).toBe("done");
		expect(save).toHaveBeenCalledOnce();
	});

	it("holds the answer of a callback that finishes while the page is kept", async () => {
		let finish = (_value: string): void => undefined;
		const page = await connect(
			() => new Promise<string>((resolve) => (finish = resolve)),
		);
		const result = page.hostProps.save("slow");
		await page.harness.flushMessages();

		page.leave();
		finish("done");
		await page.harness.flushMessages();
		page.comeBack();

		expect(await result).toBe("done");
	});

	it("finishes a render that was still starting when the page was left", async () => {
		const harness = createIframeIntegrationHarness();
		const { consumerWindow, hostWindow } = harness;
		const container = document.createElement("div");
		document.body.append(container);
		const instance = create({ tag: "page-cache-starting", url })();
		const rendered = instance.render(container);
		harness.attachHostToIframe(await harness.waitForIframe(container));
		const { postMessage } = consumerWindow;
		consumerWindow.postMessage = () => undefined;
		harness.bootstrapHost();

		transition(consumerWindow, "pagehide");
		transition(hostWindow, "pagehide");
		consumerWindow.postMessage = postMessage;
		transition(consumerWindow, "pageshow");
		transition(hostWindow, "pageshow");

		await expect(rendered).resolves.toBeUndefined();
	});

	it("does not count the time in the cache against a timeout", async () => {
		const page = await connect();
		vi.useFakeTimers();
		page.loseMessages();
		const update = page.instance.updateProps({ label: "second" });
		await vi.advanceTimersByTimeAsync(1_000);

		page.leave();
		// Chromium runs timers that ran out first, before it delivers messages.
		await vi.advanceTimersByTimeAsync(600_000);
		page.comeBack();
		await vi.advanceTimersByTimeAsync(0);

		await expect(update).resolves.toBeUndefined();
	});

	it("holds a request made while the page is kept, with its timeout", async () => {
		const page = await connect();
		vi.useFakeTimers();
		let resized: Promise<unknown> | undefined;
		page.host.on("cached", () => {
			resized = page.host.resize({ width: 1, height: 1 });
			// Without this, a wrong timeout would be an unhandled rejection.
			resized.catch(() => undefined);
		});

		page.leave();
		await vi.advanceTimersByTimeAsync(600_000);
		page.comeBack();
		await vi.advanceTimersByTimeAsync(0);

		await expect(resized).resolves.toBeUndefined();
	});

	it("sends a popup's answer that finished while the popup's page was kept", async () => {
		const harness = createPopupIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const instance = create({
			tag: "page-cache-popup-answer",
			url,
			exports: prop.object({
				pay: prop.function({ args: [], returns: prop.string() }),
			}),
		})();
		const rendering = instance.render(container, "popup");
		const { host } = await harness.bootstrapPopupHost();
		await rendering;
		let finish = (_value: string): void => undefined;
		await host.export({
			pay: () => new Promise<string>((resolve) => (finish = resolve)),
		});
		const result = instance.exports?.pay();
		await harness.flushMessages();

		// The popup visits a bank page and comes back. The page that opened it
		// stays, so it has no reason to send its call again.
		const { consumerWindow, hostWindow } = harness;
		const { postMessage } = consumerWindow;
		transition(hostWindow, "pagehide");
		consumerWindow.postMessage = () => undefined;
		finish("paid");
		await harness.flushMessages();
		consumerWindow.postMessage = postMessage;
		transition(hostWindow, "pageshow");

		await expect(result).resolves.toBe("paid");
	});

	it("still times out after a restore when the other window never answers", async () => {
		const page = await connect();
		vi.useFakeTimers();
		page.loseMessages();
		const outcome = vi.fn();
		page.instance.updateProps({ label: "second" }).catch(outcome);
		await vi.advanceTimersByTimeAsync(9_000);

		page.leave();
		page.comeBack({ answering: false });
		await vi.advanceTimersByTimeAsync(9_000);
		expect(outcome).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1_000);

		expect(outcome).toHaveBeenCalledExactlyOnceWith(
			forgeFrameError("CLOSED", "timed out"),
		);
	});

	it("keeps an open call when a liveness check was waiting for its answer", async () => {
		let finish = (_value: string): void => undefined;
		const page = await connect(
			() => new Promise<string>((resolve) => (finish = resolve)),
		);
		vi.useFakeTimers();
		const result = page.hostProps.save("slow");
		await vi.advanceTimersByTimeAsync(0);
		page.loseMessages();
		// The check goes out after 10 seconds and waits 10 more for an answer.
		await vi.advanceTimersByTimeAsync(10_000);

		page.leave();
		await vi.advanceTimersByTimeAsync(600_000);
		page.comeBack();
		await vi.advanceTimersByTimeAsync(30_000);
		finish("done");

		await expect(result).resolves.toBe("done");
	});

	it("releases a function whose release was lost with the page", async () => {
		const page = await connect();
		const owned = await (async () => {
			const fn = () => "value";
			await page.hostProps.later(fn);
			return new WeakRef(fn);
		})();
		await page.harness.flushMessages();

		// The consumer collects its copy, but the release does not arrive.
		page.loseMessages();
		await collectGarbage();
		expect(owned.deref()).toBeDefined();
		page.leave();
		page.comeBack();
		await page.harness.flushMessages();
		await expectCollected(owned);
	}, 30_000);
});

/**
 * Gives each page of a window its own listeners, as in a browser: only the page
 * that is shown gets messages and events.
 */
function separatePages(win: Window): { show(page: string): void } {
	let shown = "first";
	const add = win.addEventListener.bind(win);
	const remove = win.removeEventListener.bind(win);
	const listeners = new Map<unknown, (event: Event) => void>();
	win.addEventListener = (
		type: string,
		listener: EventListenerOrEventListenerObject,
	) => {
		const page = shown;
		const ownListener = (event: Event) => {
			if (shown !== page) return;
			if (typeof listener === "function") listener.call(win, event);
			else listener.handleEvent(event);
		};
		listeners.set(listener, ownListener);
		add(type, ownListener);
	};
	win.removeEventListener = (type: string, listener: unknown) =>
		remove(type, listeners.get(listener) as (event: Event) => void);
	return {
		show(page) {
			shown = page;
		},
	};
}

describe("a popup whose page is left and shown again", () => {
	const pay = prop.function({ args: [prop.number()], returns: prop.string() });
	const validate = prop.function({ args: [], returns: prop.string() });
	const label = prop.string().optional();
	const shortLabel = prop.string().max(5).optional();
	let popups = 0;

	/** Runs `act` as soon as a new page's request for its props arrives. */
	const whenAskedForProps = (act: () => void) =>
		new Promise<void>((resolve) => {
			const listener = (event: MessageEvent) => {
				if (!String(event.data).includes(MESSAGE_NAME.BOOTSTRAP)) return;
				window.removeEventListener("message", listener);
				act();
				resolve();
			};
			window.addEventListener("message", listener);
		});

	/** Renders a popup that calls `pay` and `later`, and exports `validate`. */
	const openPopup = async (
		onPay: (amount: number) => string | Promise<string> = String,
		initialize = true,
		hostLabel = label,
	) => {
		const harness = createPopupIntegrationHarness();
		const { hostWindow } = harness;
		const pages = separatePages(hostWindow);
		const container = document.createElement("div");
		document.body.append(container);
		const Widget = create({
			tag: `page-cache-popup-${popups++}`,
			url,
			props: { pay, label, later: props.later },
			exports: prop.object({ validate }),
		});
		const instance = Widget({
			pay: onPay as (amount: number) => string,
			later: () => undefined,
		});
		const rendering = instance.render(container, "popup");
		await harness.waitForPopupOpen();
		const hostDefinition = { pay, label: hostLabel, later: props.later };
		const host = harness.bootstrapHost(
			hostLabel === label ? Widget : (hostDefinition as never as typeof Widget),
			{ autoInit: initialize },
		);
		if (!host) throw new Error("The popup page found no consumer");
		const hostProps = await host.ready;
		if (initialize) {
			await rendering;
			await host.export({ validate: () => "valid" });
		}
		return {
			harness,
			instance,
			rendering,
			host,
			hostProps,
			/** The popup shows another page. The browser keeps this one. */
			leave(page = "bank") {
				transition(hostWindow, "pagehide");
				pages.show(page);
			},
			/** Starts the widget in the page that is shown, as a new document does. */
			async startWidget(
				beforeReady?: (page: NonNullable<typeof host>) => unknown,
			) {
				vi.resetModules();
				const library = await import("@/index");
				const schemas = library.prop;
				const second = harness.withHostGlobals(() =>
					library.initHost({
						props: {
							pay: schemas.function({
								args: [schemas.number()],
								returns: schemas.string(),
							}),
							label: schemas.string().optional(),
						},
						consumerOrigins: harness.consumerOrigin,
					}),
				);
				if (!second) throw new Error("The second page found no consumer");
				await beforeReady?.(second as never);
				const secondProps = await second.ready;
				await harness.flushMessages();
				return { host: second, hostProps: secondProps };
			},
			comeBack(page = "first") {
				pages.show(page);
				transition(hostWindow, "pageshow");
			},
		};
	};

	it("does not run a callback again when another widget page was shown meanwhile", async () => {
		const amounts: number[] = [];
		let finish = (_value: string): void => undefined;
		const popup = await openPopup((amount) => {
			amounts.push(amount);
			if (amount !== 100) return `paid ${amount}`;
			return new Promise<string>((resolve) => (finish = resolve));
		});
		const result = popup.hostProps.pay(100);
		await popup.harness.flushMessages();

		popup.leave("second");
		const second = await popup.startWidget();
		await expect(second.hostProps.pay(1)).resolves.toBe("paid 1");
		// The second page gets this answer and ignores it.
		finish("paid 100");
		await popup.harness.flushMessages();
		popup.leave("first");
		popup.comeBack();

		await expect(result).resolves.toBe("paid 100");
		expect(amounts).toEqual([100, 1]);
	});

	it.each([
		{ ending: "stays", destroy: false },
		{ ending: "was destroyed", destroy: true },
	])(
		"gives the first page an update made while a second one was shown, which $ending",
		async ({ destroy }) => {
			const popup = await openPopup(() => "old");
			popup.leave("second");
			const second = await popup.startWidget();
			await popup.instance.updateProps({ pay: () => "new", label: "new" });
			if (destroy) second.host.destroy();
			popup.leave("first");
			popup.comeBack();
			await popup.harness.flushMessages();

			await expect(popup.hostProps.pay(1)).resolves.toBe("new");
			expect(popup.hostProps.label).toBe("new");
			// The exports of the second page left with it.
			expect(popup.instance.exports).toBeUndefined();

			await popup.instance.updateProps({ label: "newer" });
			expect(popup.hostProps.label).toBe("newer");
			await popup.host.export({ validate: () => "valid again" });
			await expect(popup.instance.exports?.validate()).resolves.toBe(
				"valid again",
			);
		},
	);

	it("follows Back and Forward while the second page waits for its props", async () => {
		const popup = await openPopup();
		popup.leave("second");
		const updates = Promise.all(
			["one", "two", "three"].map((label) =>
				popup.instance.updateProps({ label }),
			),
		);
		// Its request for props waits behind the updates. Back comes right then.
		const asked = whenAskedForProps(() => {
			popup.leave("first");
			popup.comeBack();
		});
		const starting = popup.startWidget();
		await asked;
		await updates;
		await popup.harness.flushMessages();

		expect(popup.hostProps.label).toBe("three");
		await popup.instance.updateProps({ label: "after Back" });
		expect(popup.hostProps.label).toBe("after Back");
		await expect(popup.hostProps.pay(1)).resolves.toBe("1");

		popup.leave("second");
		popup.comeBack("second");
		const second = await starting;
		await popup.harness.flushMessages();
		expect(second.hostProps.label).toBe("after Back");
		await popup.instance.updateProps({ label: "after Forward" });
		expect(second.hostProps.label).toBe("after Forward");
		await expect(second.hostProps.pay(2)).resolves.toBe("2");
	});

	it("ends what waited for the second page when the first one is back", async () => {
		const popup = await openPopup();
		popup.leave("second");
		const second = await popup.startWidget();
		await (second.host as unknown as typeof popup.host).export({
			validate: () => "second",
		});
		popup.leave("bank");
		const updated = vi.fn();
		popup.host.onProps(updated);
		const call = popup.instance.exports?.validate();
		const update = popup.instance.updateProps({ label: "new" });
		await popup.harness.flushMessages();
		popup.comeBack();

		await expect(call).rejects.toThrow(
			forgeFrameError("CLOSED", "Host reconnected"),
		);
		await expect(update).resolves.toBeUndefined();
		await popup.harness.flushMessages();
		expect(popup.hostProps.label).toBe("new");
		expect(updated).toHaveBeenCalledOnce();
	});

	it("reports no error when the first page was left before its INIT arrived", async () => {
		const popup = await openPopup(undefined, false);
		const failed = vi.fn();
		popup.host.on("error", failed);
		transition(popup.harness.hostWindow, "pagehide");
		popup.host.init();
		popup.leave("second");
		await popup.startWidget();
		await popup.rendering;
		popup.leave("first");
		popup.comeBack();
		await popup.harness.flushMessages();

		await expect(popup.hostProps.pay(1)).resolves.toBe("1");
		expect(failed).not.toHaveBeenCalled();
	});

	it("delivers an export call made while the popup showed a bank page", async () => {
		const popup = await openPopup();
		vi.useFakeTimers();
		popup.leave();
		const result = popup.instance.exports?.validate();
		// The liveness check goes out meanwhile too, and nothing answers it.
		await vi.advanceTimersByTimeAsync(12_000);
		popup.comeBack();
		await vi.advanceTimersByTimeAsync(60_000);

		await expect(result).resolves.toBe("valid");
	});

	it("delivers an update made while the popup showed a bank page", async () => {
		const popup = await openPopup();
		popup.leave();
		const update = popup.instance.updateProps({ pay: () => "new" });
		await popup.harness.flushMessages();
		popup.comeBack();

		await expect(update).resolves.toBeUndefined();
		await expect(popup.hostProps.pay(1)).resolves.toBe("new");
	});

	it("delivers what was lost before anything the return itself causes", async () => {
		let callback: Promise<string> | undefined;
		const popup = await openPopup(() => {
			callback = popup.instance.exports?.validate();
			return "paid";
		});
		transition(popup.harness.hostWindow, "pagehide");
		// Held until the page is back, where its handler calls an export.
		const held = popup.hostProps.pay(1);
		popup.leave();
		const call = popup.instance.exports?.validate();
		const update = popup.instance.updateProps({ label: "new" });
		await popup.harness.flushMessages();
		popup.comeBack();

		await expect(call).resolves.toBe("valid");
		await expect(update).resolves.toBeUndefined();
		await expect(held).resolves.toBe("paid");
		await expect(callback).resolves.toBe("valid");
		expect(popup.hostProps.label).toBe("new");
	});

	it("delivers an update that failed at its timeout once the page is back", async () => {
		const popup = await openPopup();
		vi.useFakeTimers();
		popup.leave();
		const update = popup.instance.updateProps({ label: "new" });
		const outcome = expect(update).rejects.toMatchObject({ code: "CLOSED" });
		await vi.advanceTimersByTimeAsync(30_000);
		await outcome;
		popup.comeBack();
		await vi.advanceTimersByTimeAsync(0);
		expect(popup.hostProps.label).toBe("new");

		// The page is up to date now, so another return repeats nothing.
		const updated = vi.fn();
		popup.host.onProps(updated);
		popup.leave();
		popup.comeBack();
		await vi.advanceTimersByTimeAsync(0);
		expect(updated).not.toHaveBeenCalled();
	});

	it("does not repeat props that the page already has", async () => {
		const popup = await openPopup();
		await popup.instance.updateProps({ label: "new" });
		const updated = vi.fn();
		popup.host.onProps(updated);
		popup.leave();
		popup.comeBack();
		await popup.harness.flushMessages();

		await expect(popup.hostProps.pay(1)).resolves.toBe("1");
		expect(updated).not.toHaveBeenCalled();
	});

	it("reports props that the page refuses once it is back", async () => {
		const popup = await openPopup();
		const failed = vi.fn();
		popup.instance.event.on("error", failed);
		popup.leave("second");
		await popup.startWidget();
		popup.leave("first");
		vi.spyOn(popup.harness.hostWindow, "postMessage").mockImplementation(() => {
			throw new Error("The window refuses messages");
		});
		popup.comeBack();
		await popup.harness.flushMessages();

		expect(failed).toHaveBeenCalledWith(
			expect.objectContaining({ message: "The window refuses messages" }),
		);
	});

	it("reports an update that the page refused only to its caller", async () => {
		const popup = await openPopup(undefined, true, shortLabel);
		const failed = vi.fn();
		popup.instance.event.on("error", failed);
		await expect(
			popup.instance.updateProps({ label: "too long" }),
		).rejects.toThrow(forgeFrameError("VALIDATION"));
		for (let visit = 0; visit < 2; visit++) {
			popup.leave();
			popup.comeBack();
			await popup.harness.flushMessages();
		}

		expect(failed).not.toHaveBeenCalled();
		await popup.instance.updateProps({ label: "ok" });
		expect(popup.hostProps.label).toBe("ok");
	});

	it("reports props that the page refuses once, however often it is shown", async () => {
		const popup = await openPopup(undefined, true, shortLabel);
		const failed = vi.fn();
		popup.instance.event.on("error", failed);
		popup.leave("second");
		await popup.startWidget();
		await popup.instance.updateProps({ label: "too long" });
		popup.leave("first");
		for (let visit = 0; visit < 2; visit++) {
			popup.comeBack();
			await popup.harness.flushMessages();
			popup.leave();
		}

		expect(failed).toHaveBeenCalledExactlyOnceWith(
			forgeFrameError("VALIDATION"),
		);
	});

	it("reports refused props once when the visitor goes back, forward and back", async () => {
		const popup = await openPopup(undefined, true, shortLabel);
		const failed = vi.fn();
		popup.instance.event.on("error", failed);
		popup.leave("second");
		const second = await popup.startWidget();
		await popup.instance.updateProps({ label: "too long" });
		for (const page of ["first", "second", "first"]) {
			popup.leave(page);
			popup.comeBack(page);
			await popup.harness.flushMessages();
		}
		expect(failed).toHaveBeenCalledOnce();

		// Later props are new ones, which each page gets, or refuses, again.
		await expect(
			popup.instance.updateProps({ label: "too long again" }),
		).rejects.toThrow(forgeFrameError("VALIDATION"));
		popup.leave("second");
		popup.comeBack("second");
		await popup.harness.flushMessages();
		expect(second.hostProps.label).toBe("too long again");
		await popup.instance.updateProps({ label: "ok" });
		popup.leave("first");
		popup.comeBack();
		await popup.harness.flushMessages();
		expect(popup.hostProps.label).toBe("ok");
		expect(failed).toHaveBeenCalledOnce();
	});

	it("reports refused props once when the visitor leaves before the page answers", async () => {
		const popup = await openPopup(undefined, true, shortLabel);
		const failed = vi.fn();
		popup.instance.event.on("error", failed);
		popup.leave("second");
		await popup.startWidget();
		await popup.instance.updateProps({ label: "too long" });
		popup.leave("first");
		popup.comeBack();
		popup.leave();
		await popup.harness.flushMessages();
		popup.comeBack();
		await popup.harness.flushMessages();

		expect(failed).toHaveBeenCalledOnce();
	});

	it.each([
		{ answer: "accepts", hostLabel: label, latest: ["b"], refused: 0 },
		{ answer: "refuses", hostLabel: shortLabel, latest: [], refused: 1 },
	])(
		"sends queued props once to the page that is back, which $answer them",
		async ({ hostLabel, latest, refused }) => {
			const popup = await openPopup(undefined, true, hostLabel);
			const failed = vi.fn();
			popup.instance.event.on("error", failed);
			popup.leave("second");
			await popup.startWidget();
			popup.leave();
			const last = refused ? "too long" : "b";
			const updates = Promise.allSettled(
				["a", last].map((value) =>
					popup.instance.updateProps({ label: value }),
				),
			);
			await popup.harness.flushMessages();
			const shown: unknown[] = [];
			popup.host.onProps((next) => shown.push(next.label));
			popup.comeBack();
			await popup.harness.flushMessages();

			expect(shown).toEqual(latest);
			expect((await updates).map(({ status }) => status)).toEqual([
				"fulfilled",
				refused ? "rejected" : "fulfilled",
			]);
			expect(failed).not.toHaveBeenCalled();
		},
	);

	it("keeps what a new page exports before it has its props", async () => {
		const popup = await openPopup();
		popup.leave("second");
		const updates = ["one", "two", "three"].map((value) =>
			popup.instance.updateProps({ label: value }),
		);
		const second = await popup.startWidget((host) =>
			host.export({ validate: () => "early" }),
		);
		await Promise.all(updates);

		expect(second.hostProps.label).toBe("three");
		await expect(popup.instance.exports?.validate()).resolves.toBe("early");
	});

	it("rejects a held call to a callback that was replaced meanwhile, without running either", async () => {
		const old = vi.fn(String);
		const next = vi.fn(String);
		const popup = await openPopup(old);
		transition(popup.harness.hostWindow, "pagehide");
		const held = popup.hostProps.pay(5);
		popup.leave("second");
		await popup.startWidget();
		await popup.instance.updateProps({ pay: next });
		popup.leave("first");
		popup.comeBack();

		await expect(held).rejects.toThrow(forgeFrameError("CLOSED", "not found"));
		expect(old).not.toHaveBeenCalled();
		expect(next).not.toHaveBeenCalled();
		await popup.harness.flushMessages();
		await expect(popup.hostProps.pay(5)).resolves.toBe("5");
		expect(next).toHaveBeenCalledOnce();
	});

	it("starts a page that waited for its props while another made many calls", async () => {
		const popup = await openPopup();
		popup.leave("second");
		const asked = whenAskedForProps(() => {
			popup.leave("first");
			popup.comeBack();
		});
		const starting = popup.startWidget();
		await asked;
		await popup.harness.flushMessages();
		for (let call = 0; call < 60; call++) await popup.hostProps.pay(call);
		popup.leave("second");
		popup.comeBack("second");

		const second = await starting;
		await expect(second.hostProps.pay(1)).resolves.toBe("1");
	});

	it("reports nothing when the instance closes while it brings the page up to date", async () => {
		const popup = await openPopup();
		const failed = vi.fn();
		popup.instance.event.on("error", failed);
		popup.leave("second");
		await popup.startWidget();
		popup.leave("first");
		// The page is left again before it answers.
		vi.spyOn(popup.harness.hostWindow, "postMessage").mockReturnValue();
		popup.comeBack();
		await popup.harness.flushMessages();
		await popup.instance.close();

		expect(failed).not.toHaveBeenCalled();
	});

	it("ignores a notice from any window but its popup", async () => {
		const popup = await openPopup();
		const { harness } = popup;
		dispatchForgeFrameRequest({
			targetWindow: harness.consumerWindow,
			sourceWindow: createFrameWindow(),
			origin: harness.hostOrigin,
			name: "forgeframe_restored",
			data: { sessionId: "other" },
			claimedUid: popup.host.uid,
		});
		await harness.flushMessages();

		await expect(popup.instance.exports?.validate()).resolves.toBe("valid");
	});

	it("releases a function that was collected during a long bank visit", async () => {
		const popup = await openPopup();
		const owned = await (async () => {
			const fn = () => "value";
			await popup.hostProps.later(fn);
			return new WeakRef(fn);
		})();
		await popup.harness.flushMessages();

		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		const { hostWindow } = popup.harness;
		const posted = vi.spyOn(hostWindow, "postMessage");
		popup.leave();
		void collectGarbage();
		await vi.waitFor(() => expect(posted).toHaveBeenCalled());
		await vi.advanceTimersByTimeAsync(600_000);
		vi.useRealTimers();
		popup.comeBack();
		await popup.harness.flushMessages();
		await expectCollected(owned);
	}, 30_000);
});

it("sends no notice from an iframe, whose consumer was kept with it", async () => {
	const page = await connect();
	const posted = vi.spyOn(page.harness.consumerWindow, "postMessage");
	transition(page.harness.hostWindow, "pagehide");
	transition(page.harness.hostWindow, "pageshow");

	expect(posted).not.toHaveBeenCalled();
});
