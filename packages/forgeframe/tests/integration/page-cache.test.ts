/**
 * Integration tests for a page the browser keeps in its back/forward cache:
 * the `cached` and `restored` events, and work that was open meanwhile.
 *
 * The events are simulated here; `tests/browser/page-cache.spec.ts` uses the
 * real cache.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { create, initHost, prop } from "@/index";
import { collectGarbage } from "../collect-garbage";
import { forgeFrameError } from "../forgeframe-error";
import {
	createIframeIntegrationHarness,
	createPopupIntegrationHarness,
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

describe("a popup whose page is left and shown again", () => {
	const pay = prop.function({ args: [prop.number()], returns: prop.string() });
	const validate = prop.function({ args: [], returns: prop.string() });
	let popups = 0;

	/** Renders a popup that calls `pay` and `later`, and exports `validate`. */
	const openPopup = async (
		onPay: (amount: number) => string | Promise<string> = String,
	) => {
		const harness = createPopupIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const Widget = create({
			tag: `page-cache-popup-${popups++}`,
			url,
			props: { pay, later: props.later },
			exports: prop.object({ validate }),
		});
		const instance = Widget({
			pay: onPay as (amount: number) => string,
			later: () => undefined,
		});
		const rendering = instance.render(container, "popup");
		const { host, hostProps } = await harness.bootstrapPopupHost(Widget);
		await rendering;
		await host.export({ validate: () => "valid" });
		const { hostWindow } = harness;
		const { postMessage } = hostWindow;
		const lost = vi.fn();
		return {
			harness,
			instance,
			hostProps,
			/** The popup shows another page, which the browser gives no messages. */
			leave() {
				transition(hostWindow, "pagehide");
				hostWindow.postMessage = lost;
			},
			lost,
			receiveMessages() {
				hostWindow.postMessage = postMessage;
			},
			comeBack() {
				this.receiveMessages();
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
		popup.leave();

		// The second page is a new document, so it loads the library again.
		popup.receiveMessages();
		vi.resetModules();
		const library = await import("@/index");
		const second = popup.harness.withHostGlobals(() =>
			library.initHost({
				props: {
					pay: library.prop.function({
						args: [library.prop.number()],
						returns: library.prop.string(),
					}),
				},
				consumerOrigins: popup.harness.consumerOrigin,
			}),
		);
		const secondProps = await second?.ready;
		await expect(secondProps?.pay(1)).resolves.toBe("paid 1");
		// The second page gets this answer and ignores it.
		finish("paid 100");
		await popup.harness.flushMessages();
		popup.comeBack();

		await expect(result).resolves.toBe("paid 100");
		expect(amounts).toEqual([100, 1]);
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

	it("releases a function that was collected during a long bank visit", async () => {
		const popup = await openPopup();
		const owned = await (async () => {
			const fn = () => "value";
			await popup.hostProps.later(fn);
			return new WeakRef(fn);
		})();
		await popup.harness.flushMessages();

		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		popup.leave();
		void collectGarbage();
		await vi.waitFor(() => expect(popup.lost).toHaveBeenCalled());
		await vi.advanceTimersByTimeAsync(600_000);
		vi.useRealTimers();
		popup.comeBack();
		await popup.harness.flushMessages();
		await expectCollected(owned);
	}, 30_000);
});
