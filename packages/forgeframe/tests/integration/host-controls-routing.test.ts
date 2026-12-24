/**
 * Integration tests covering host control channels and routing guards.
 *
 * Verifies that host builtins operate through the real messaging pipeline and
 * that spoofed or untrusted message sources are rejected.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { MESSAGE_NAME } from "@/constants";
import { create, prop } from "@/index";
import type { Dimensions, PropsDefinition } from "@/types";
import { forgeFrameError } from "../forgeframe-error";
import { createFrameWindow } from "../frame-window";
import {
	getVerifiedHostOrigin,
	setVerifiedHostOrigin,
} from "../peer-host-origin";
import {
	createIframeIntegrationHarness,
	dispatchForgeFrameRequest,
	type IframeIntegrationHarness,
	readLastPostedMessageData,
} from "./helpers";

type ControlProps = {
	label: string;
};

const CONTROL_PROP_DEFINITIONS: PropsDefinition<ControlProps> = {
	label: { schema: prop.string() },
};

/** A real window outside the session, whose postMessage replies are recorded. */
function createRecordingWindow(): Window {
	const recording = createFrameWindow();
	vi.spyOn(recording, "postMessage").mockImplementation(() => {});
	return recording;
}

describe("Host controls and routing integration", () => {
	let harness: IframeIntegrationHarness | null = null;

	afterEach(async () => {
		await harness?.cleanup();
		harness = null;
		vi.restoreAllMocks();
	});

	it.each([
		["opacity", { opacity: 0.5 }, "0.5", ""],
		["display", { display: "none" }, "", ""],
		["visibility", { visibility: "hidden" }, "", ""],
		["transition", { transition: "opacity 2s" }, "", "opacity 2s"],
	] as const)(
		"applies show requested before iframe creation with configured %s",
		async (property, style, opacity, transition) => {
			harness = createIframeIntegrationHarness();
			const container = document.createElement("div");
			document.body.append(container);
			const instance = create({
				tag: `integration-prerender-show-${property}`,
				url: "https://host.example.com/widget",
				attributes: { loading: "lazy" },
				style,
			})();
			instance.event.on("render", () => instance.show());
			const rendering = instance.render(container);
			const { iframe } = await harness.bootstrapIframeHost(container);
			await rendering;
			expect(iframe.style.display).toBe("");
			expect(iframe.style.visibility).toBe("visible");
			expect(iframe.style.opacity).toBe(opacity);
			expect(iframe.style.transition).toBe(transition);
		},
	);

	it.each([
		[["show", "hide"], "none", "hidden"],
		[["hide", "show"], "", "visible"],
		[["show", "hide", "show"], "", "visible"],
	] as const)(
		"preserves the last visibility request before iframe creation: %s",
		async (controls, display, visibility) => {
			harness = createIframeIntegrationHarness();
			const container = document.createElement("div");
			document.body.append(container);
			const instance = create({
				tag: `integration-prerender-controls-${controls.join("-")}`,
				url: "https://host.example.com/widget",
				style: {
					display: "none",
					visibility: "hidden",
					opacity: 0.5,
					transition: "opacity 2s",
				},
			})();
			instance.event.on("render", () => {
				for (const control of controls) void instance[control]();
			});
			const rendering = instance.render(container);
			const { iframe } = await harness.bootstrapIframeHost(container);
			await rendering;
			expect(iframe.style.display).toBe(display);
			expect(iframe.style.visibility).toBe(visibility);
			expect(iframe.style.opacity).toBe("0.5");
			expect(iframe.style.transition).toBe("opacity 2s");
		},
	);

	it("preserves an acknowledged host hide while initial rendering completes", async () => {
		harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const Component = create({
			tag: "integration-hide-during-initialization",
			url: "https://host.example.com/widget",
		});
		const instance = Component();
		const rendered = vi.fn();
		instance.event.on("rendered", rendered);
		const rendering = instance.render(container);
		const { host, iframe } = await harness.bootstrapIframeHost(container);
		await host.ready;
		await host.hide();
		expect(iframe.style.display).toBe("none");
		await rendering;
		expect(rendered).toHaveBeenCalledOnce();
		expect(iframe.style.display).toBe("none");
		expect(iframe.style.visibility).toBe("hidden");
		await host.show();
		expect(iframe.style.display).toBe("");
		expect(iframe.style.visibility).toBe("visible");
	});

	it.each([
		["block", { style: { display: "block" } }, "block", ""],
		[
			"important flex",
			{ attributes: { style: "display: flex !important" } },
			"flex",
			"important",
		],
		["absent", {}, "", ""],
		["none", { style: { display: "none" } }, "", ""],
		[
			"important none",
			{ attributes: { style: "display: none !important" } },
			"",
			"",
		],
	] as const)(
		"restores %s configured display after rendering, whoever requests it",
		async (_name, config, display, priority) => {
			harness = createIframeIntegrationHarness();
			const container = document.createElement("div");
			document.body.append(container);
			const instance = create({
				tag: "integration-configured-display",
				url: "https://host.example.com/widget",
				...config,
			})();
			const rendering = instance.render(container);
			const { host, iframe } = await harness.bootstrapIframeHost(container);
			await rendering;
			const expectShown = () => {
				expect(iframe.style.display).toBe(display);
				expect(iframe.style.getPropertyPriority("display")).toBe(priority);
				expect(iframe.style.visibility).toBe("visible");
			};

			await instance.hide();
			expect(iframe.style.display).toBe("none");
			await instance.show();
			expectShown();

			await instance.hide();
			await instance.hide();
			expect(iframe.style.display).toBe("none");
			await instance.show();
			await instance.show();
			expectShown();

			await host.hide();
			expect(iframe.style.display).toBe("none");
			expect(iframe.style.visibility).toBe("hidden");
			await host.show();
			expectShown();
		},
	);

	it.each(["before", "during"] as const)(
		"keeps the configured display when shown %s loading",
		async (phase) => {
			harness = createIframeIntegrationHarness();
			const container = document.createElement("div");
			document.body.append(container);
			const instance = create({
				tag: `integration-display-show-${phase}`,
				url: "https://host.example.com/widget",
				style: { display: "block" },
			})();
			if (phase === "before")
				instance.event.on("render", () => instance.show());
			const rendering = instance.render(container);
			const rendered = vi.fn();
			instance.event.on("rendered", rendered);
			const { iframe } = await harness.bootstrapIframeHost(container);
			if (phase === "during") {
				expect(iframe.style.display).toBe("none");
				await instance.show();
			}
			expect(rendered).not.toHaveBeenCalled();
			expect(iframe.style.display).toBe("block");
			await rendering;
			expect(iframe.style.display).toBe("block");
			await instance.hide();
			await instance.show();
			expect(iframe.style.display).toBe("block");
			expect(iframe.style.visibility).toBe("visible");
		},
	);

	it("rejects oversized exports without replacing acknowledged exports", async () => {
		harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const definitions = { label: prop.string() };
		const Component = create({
			tag: "integration-export-capacity",
			url: "https://host.example.com/widget",
			props: definitions,
		});
		const instance = Component({ label: "exporter" });
		const rendering = instance.render(container);
		const { host } = await harness.bootstrapIframeHost(container, definitions);
		await rendering;
		const methods = Object.fromEntries(
			Array.from({ length: 500 }, (_, index) => [`m${index}`, () => index]),
		);
		await harness.withHostGlobalsAsync(() => host.export(methods));
		const first = instance.exports as Record<string, () => Promise<number>>;
		await expect(first.m0?.()).resolves.toBe(0);
		const oversized = Object.fromEntries(
			Array.from({ length: 501 }, (_, index) => [
				`m${index}`,
				() => index + 1000,
			]),
		);
		await expect(
			harness.withHostGlobalsAsync(() => host.export(oversized)),
		).rejects.toMatchObject({
			code: "CAPACITY",
			message: expect.stringContaining("500 distinct callback limit"),
		});
		expect(instance.exports).toBe(first);
		await expect(first.m0?.()).resolves.toBe(0);
		await expect(first.m499?.()).resolves.toBe(499);
		await harness.withHostGlobalsAsync(() => host.export({ next: () => 42 }));
		const next = instance.exports as { next: () => Promise<number> };
		await expect(next.next()).resolves.toBe(42);
		await expect(first.m0?.()).rejects.toThrow(
			forgeFrameError("CLOSED", "not found"),
		);
	});

	it("captures exported array entries once and rejects missing entries before replacing exports", async () => {
		harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const Component = create({
			tag: "integration-export-array-accessors",
			url: "https://host.example.com/widget",
			exports: prop.any<{ values: string[]; run: () => number }>(),
		});
		const instance = Component();
		const rendering = instance.render(container);
		const { host } = await harness.bootstrapIframeHost(container);
		await rendering;
		let reads = 0;
		const values: string[] = [];
		Object.defineProperty(values, "0", {
			enumerable: true,
			get: () => (++reads === 1 ? "captured" : undefined),
		});
		await host.export({ values, run: () => 42 });
		const previous = instance.exports;
		if (!previous) throw new Error("Missing captured exports");
		expect(reads).toBe(1);
		expect(previous.values).toEqual(["captured"]);
		const missing: unknown[] = [];
		Object.defineProperty(missing, "0", { get: () => undefined });
		await expect(
			host.export({ values: missing, run: () => 100 }),
		).rejects.toThrow(forgeFrameError("VALIDATION", "undefined array entry"));
		expect(instance.exports).toBe(previous);
		await expect(previous.run()).resolves.toBe(42);
		await host.export({ values: ["recovered"], run: () => 7 });
		expect(instance.exports?.values).toEqual(["recovered"]);
		await expect(instance.exports?.run()).resolves.toBe(7);
		await expect(previous.run()).rejects.toThrow(
			forgeFrameError("CLOSED", "not found"),
		);
	});

	it("rolls back peer registrations when final response encoding fails", async () => {
		harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const Component = create({
			tag: "integration-peer-message-encoding",
			peers: "same-origin",
			url: "https://host.example.com/widget",
		});
		const requester = Component();
		const sibling = Component();
		const initial = () => 42;
		(sibling as { exports?: unknown }).exports = { initial };
		const rendering = requester.render(container);
		const { host } = await harness.bootstrapIframeHost(container);
		await rendering;
		setVerifiedHostOrigin(getVerifiedHostOrigin(requester), sibling);
		const peers = await host.getPeerInstances();
		const held = peers[0]?.exports as { initial: () => Promise<number> };
		const failedMethods = Object.fromEntries(
			Array.from({ length: 499 }, (_, index) => [`m${index}`, () => index]),
		);
		(sibling as { exports?: unknown }).exports = {
			initial,
			...failedMethods,
			metadata: 1n,
		};
		await expect(host.getPeerInstances()).rejects.toThrow(/serializ/i);
		await expect(held.initial()).resolves.toBe(42);
		(sibling as { exports?: unknown }).exports = { initial, fresh: () => 7 };
		const recovered = await host.getPeerInstances();
		const methods = recovered[0]?.exports as {
			initial: () => Promise<number>;
			fresh: () => Promise<number>;
		};
		await expect(methods.initial()).resolves.toBe(42);
		await expect(methods.fresh()).resolves.toBe(7);
		await expect(held.initial()).resolves.toBe(42);
	});

	it("excludes peers whose hosts were verified at another origin", async () => {
		harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const Component = create({
			tag: "integration-peer-origin-scope",
			peers: "same-origin",
			url: "https://host.example.com/widget",
		});
		const Other = create({
			tag: "integration-peer-origin-scope-other",
			peers: "same-origin",
			url: "https://other.example.com/widget",
		});
		const requester = Component();
		const sameOrigin = Component();
		const foreignSameTag = Component();
		const foreignOtherTag = Other();
		(sameOrigin as { exports?: unknown }).exports = { id: "same-origin" };
		(foreignSameTag as { exports?: unknown }).exports = {
			secret: () => "foreign-same-tag",
		};
		(foreignOtherTag as { exports?: unknown }).exports = {
			secret: () => "foreign-other-tag",
		};
		const rendering = requester.render(container);
		const { host } = await harness.bootstrapIframeHost(container);
		await rendering;
		const requesterOrigin = getVerifiedHostOrigin(requester);
		expect(requesterOrigin).toBe("https://host.example.com");
		setVerifiedHostOrigin(requesterOrigin, sameOrigin);
		setVerifiedHostOrigin(
			"https://other.example.com",
			foreignSameTag,
			foreignOtherTag,
		);

		for (const options of [undefined, { allTags: true }]) {
			await expect(
				harness.withHostGlobalsAsync(() => host.getPeerInstances(options)),
			).resolves.toEqual([
				{
					uid: sameOrigin.uid,
					tag: "integration-peer-origin-scope",
					exports: { id: "same-origin" },
				},
			]);
		}
	});

	it("admits peers on other host origins whose peers matcher lists the requester", async () => {
		harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const Requester = create({
			tag: "integration-peer-domains-requester",
			peers: "same-origin",
			url: "https://host.example.com/widget",
		});
		const Shared = create({
			tag: "integration-peer-domains-shared",
			url: "https://partner.example.com/widget",
			peers: "https://host.example.com",
		});
		const Private = create({
			tag: "integration-peer-domains-private",
			peers: "same-origin",
			url: "https://partner.example.com/private",
		});
		const requester = Requester();
		const shared = Shared();
		const privatePeer = Private();
		(shared as { exports?: unknown }).exports = { run: () => "shared-partner" };
		(privatePeer as { exports?: unknown }).exports = {
			run: () => "private-partner",
		};
		const rendering = requester.render(container);
		const { host } = await harness.bootstrapIframeHost(container);
		await rendering;
		setVerifiedHostOrigin("https://partner.example.com", shared, privatePeer);

		const peers = await harness.withHostGlobalsAsync(() =>
			host.getPeerInstances({ allTags: true }),
		);
		expect(peers.map(({ uid, tag }) => ({ uid, tag }))).toEqual([
			{ uid: shared.uid, tag: "integration-peer-domains-shared" },
		]);
		const exports = peers[0]?.exports as { run: () => Promise<string> };
		await expect(
			harness.withHostGlobalsAsync(() => exports.run()),
		).resolves.toBe("shared-partner");
	});

	it("rejects discovery from a host whose component has not enabled peers", async () => {
		harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const Private = create({
			tag: "integration-peers-disabled",
			url: "https://host.example.com/widget",
		});
		const requester = Private();
		const other = Private();
		(other as { exports?: unknown }).exports = { secret: () => "private" };
		const rendering = requester.render(container);
		const { host } = await harness.bootstrapIframeHost(container);
		await rendering;
		setVerifiedHostOrigin(getVerifiedHostOrigin(requester), other);

		await expect(
			harness.withHostGlobalsAsync(() => host.getPeerInstances()),
		).rejects.toThrow(
			forgeFrameError(
				"VALIDATION",
				'Peer discovery is not enabled for component "integration-peers-disabled". Set peers: "same-origin", or an origin matcher, in its create() options.',
			),
		);
	});

	it("never lists components without peers, even with allTags", async () => {
		harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const Requester = create({
			tag: "integration-peers-opted-in",
			peers: "same-origin",
			url: "https://host.example.com/widget",
		});
		const Private = create({
			tag: "integration-peers-opted-out",
			url: "https://host.example.com/private",
		});
		const requester = Requester();
		const listed = Requester();
		const hidden = Private();
		(listed as { exports?: unknown }).exports = { id: "listed" };
		(hidden as { exports?: unknown }).exports = { secret: () => "hidden" };
		const rendering = requester.render(container);
		const { host } = await harness.bootstrapIframeHost(container);
		await rendering;
		setVerifiedHostOrigin(getVerifiedHostOrigin(requester), listed, hidden);

		for (const options of [undefined, { allTags: true }]) {
			await expect(
				harness.withHostGlobalsAsync(() => host.getPeerInstances(options)),
			).resolves.toEqual([
				{
					uid: listed.uid,
					tag: "integration-peers-opted-in",
					exports: { id: "listed" },
				},
			]);
		}
	});

	it("rejects the renamed anyConsumer option without asking the consumer", async () => {
		harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const Component = create({
			tag: "integration-peers-any-consumer",
			peers: "same-origin",
			url: "https://host.example.com/widget",
		});
		const requester = Component();
		const rendering = requester.render(container);
		const { host } = await harness.bootstrapIframeHost(container);
		await rendering;

		await expect(
			harness.withHostGlobalsAsync(() =>
				// @ts-expect-error anyConsumer is a removed option.
				host.getPeerInstances({ anyConsumer: true }),
			),
		).rejects.toThrow(
			forgeFrameError(
				"VALIDATION",
				'getPeerInstances() option "anyConsumer" was renamed. Use { allTags: true } to include other component tags.',
			),
		);
	});

	it("recovers export callback capacity after final message encoding fails", async () => {
		harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const Component = create({
			tag: "integration-export-message-encoding",
			url: "https://host.example.com/widget",
			exports: prop.record(prop.function<() => number>()),
		});
		const instance = Component();
		const rendering = instance.render(container);
		const { host } = await harness.bootstrapIframeHost(container);
		await rendering;
		const methods = Object.fromEntries(
			Array.from({ length: 500 }, (_, index) => [`m${index}`, () => index]),
		);
		await host.export(methods);
		const previous = instance.exports;
		if (!previous) throw new Error("Missing initial exports");
		const replacement = Object.fromEntries(
			Array.from({ length: 500 }, (_, index) => [
				`m${index}`,
				() => index + 500,
			]),
		);

		await expect(
			host.export({ ...replacement, metadata: 1n }),
		).rejects.toMatchObject({
			code: "VALIDATION",
			message: expect.stringMatching(/BigInt/),
			cause: expect.any(TypeError),
		});
		await expect(
			host.resize({
				// @ts-expect-error A BigInt cannot be encoded in a message.
				width: 1n,
				height: 10,
			}),
		).rejects.toMatchObject({
			code: "VALIDATION",
			cause: expect.any(TypeError),
		});
		expect(instance.exports).toBe(previous);
		await expect(previous.m0?.()).resolves.toBe(0);
		await expect(previous.m499?.()).resolves.toBe(499);
		await host.export({ fresh: () => 1001 });
		const current = instance.exports;
		if (!current) throw new Error("Missing replacement exports");
		await expect(current.fresh?.()).resolves.toBe(1001);
		await expect(previous.m0?.()).rejects.toThrow(
			forgeFrameError("CLOSED", "not found"),
		);
	});

	it("preserves held peer methods when discovery exceeds cumulative relay capacity", async () => {
		harness = createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const definitions = { label: prop.string() };
		const Component = create({
			tag: "integration-peer-capacity",
			peers: "same-origin",
			url: "https://host.example.com/widget",
			props: definitions,
		});
		const requester = Component({ label: "requester" });
		const sibling = Component({ label: "sibling" });
		const initial = () => 42;
		(sibling as { exports?: unknown }).exports = { initial };
		const rendering = requester.render(container);
		const { host } = await harness.bootstrapIframeHost(container, definitions);
		await rendering;
		setVerifiedHostOrigin(getVerifiedHostOrigin(requester), sibling);
		const peers = await harness.withHostGlobalsAsync(() =>
			host.getPeerInstances(),
		);
		const held = peers[0]?.exports as { initial: () => Promise<number> };
		await expect(held.initial()).resolves.toBe(42);
		(sibling as { exports?: unknown }).exports = {
			initial,
			...Object.fromEntries(
				Array.from({ length: 500 }, (_, index) => [`m${index}`, () => index]),
			),
		};
		await expect(
			harness.withHostGlobalsAsync(() => host.getPeerInstances()),
		).rejects.toMatchObject({
			code: "CAPACITY",
			message: expect.stringContaining("500 distinct callback limit"),
		});
		await expect(held.initial()).resolves.toBe(42);
		(sibling as { exports?: unknown }).exports = { initial, next: () => 7 };
		const recovered = await harness.withHostGlobalsAsync(() =>
			host.getPeerInstances(),
		);
		const methods = recovered[0]?.exports as {
			initial: () => Promise<number>;
			next: () => Promise<number>;
		};
		await expect(methods.initial()).resolves.toBe(42);
		await expect(methods.next()).resolves.toBe(7);
	});

	it("should deliver host builtins through the real iframe messaging pipeline", async () => {
		harness = createIframeIntegrationHarness();

		const container = document.createElement("div");
		document.body.appendChild(container);

		const lifecycle: string[] = [];
		const onFocus = vi.fn();
		const onResize = vi.fn();
		const errorEvent = vi.fn();
		const onExports = vi.fn();

		const ControlsComponent = create({
			tag: "integration-host-controls-component",
			peers: "same-origin",
			url: "https://host.example.com/widget",
			props: CONTROL_PROP_DEFINITIONS,
		});

		const instance = ControlsComponent({ label: "Primary" });
		instance.event.on("error", errorEvent);
		instance.event.on("resize", onResize);
		instance.event.on("focus", onFocus);
		instance.event.on("exports", onExports);
		for (const name of ["render", "rendered", "close", "closed"] as const) {
			instance.event.on(name, () => {
				lifecycle.push(name);
			});
		}

		const sibling = ControlsComponent({ label: "Sibling" });
		(sibling as { exports?: unknown }).exports = { peer: "sibling" };

		const renderPromise = instance.render(container);
		const { host, iframe } = await harness.bootstrapIframeHost(
			container,
			CONTROL_PROP_DEFINITIONS,
		);

		await expect(renderPromise).resolves.toBeUndefined();
		setVerifiedHostOrigin(getVerifiedHostOrigin(instance), sibling);

		const resizeDimensions: Dimensions = { width: 320, height: 240 };
		await harness.withHostGlobalsAsync(() => host.resize(resizeDimensions));
		expect(iframe.style.width).toBe("320px");
		expect(iframe.style.height).toBe("240px");
		expect(onResize).toHaveBeenCalledWith(resizeDimensions);

		await harness.withHostGlobalsAsync(() => host.hide());
		expect(iframe.style.display).toBe("none");
		expect(iframe.style.visibility).toBe("hidden");

		await harness.withHostGlobalsAsync(() => host.show());
		expect(iframe.style.display).toBe("");
		expect(iframe.style.visibility).toBe("visible");

		await harness.withHostGlobalsAsync(() => host.focus());
		expect(onFocus).toHaveBeenCalledTimes(1);

		await harness.withHostGlobalsAsync(() =>
			host.reportError(new Error("host-side integration error")),
		);
		expect(errorEvent).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({
				message: "host-side integration error",
			}),
		);

		await harness.withHostGlobalsAsync(() =>
			host.export({
				ready: true,
				ping: (value: string) => `pong:${value}`,
			}),
		);
		const exported = instance.exports as {
			ready: boolean;
			ping: (value: string) => Promise<string>;
		};
		expect(exported.ready).toBe(true);
		await expect(exported.ping("live")).resolves.toBe("pong:live");
		expect(onExports).toHaveBeenCalledExactlyOnceWith(instance.exports);

		await expect(
			harness.withHostGlobalsAsync(() => host.getPeerInstances()),
		).resolves.toEqual([
			{
				uid: sibling.uid,
				tag: "integration-host-controls-component",
				exports: { peer: "sibling" },
			},
		]);

		await harness.withHostGlobalsAsync(() => host.close());

		expect(lifecycle).toEqual(["render", "rendered", "close", "closed"]);
		expect(container.querySelector("iframe")).toBeNull();
	});

	it("should reject untrusted and spoofed windows on both consumer and host runtimes", async () => {
		harness = createIframeIntegrationHarness();

		const container = document.createElement("div");
		document.body.appendChild(container);

		const ControlsComponent = create({
			tag: "integration-routing-guards-component",
			url: "https://host.example.com/widget",
			props: CONTROL_PROP_DEFINITIONS,
		});

		const instance = ControlsComponent({ label: "Original" });

		const renderPromise = instance.render(container);
		const { host, hostProps } = await harness.bootstrapIframeHost(
			container,
			CONTROL_PROP_DEFINITIONS,
		);

		await expect(renderPromise).resolves.toBeUndefined();

		const evilHostWindow = createRecordingWindow();
		dispatchForgeFrameRequest({
			targetWindow: harness.consumerWindow,
			sourceWindow: evilHostWindow,
			origin: "https://evil.example.com",
			name: MESSAGE_NAME.EXPORT,
			data: { ready: "evil" },
			claimedUid: host.uid,
			claimedDomain: harness.hostOrigin,
		});
		await harness.flushMessages();

		expect(instance.exports).toBeUndefined();
		expect(evilHostWindow.postMessage).not.toHaveBeenCalled();

		const spoofedTrustedHostWindow = createRecordingWindow();
		dispatchForgeFrameRequest({
			targetWindow: harness.consumerWindow,
			sourceWindow: spoofedTrustedHostWindow,
			origin: harness.hostOrigin,
			name: MESSAGE_NAME.EXPORT,
			data: { ready: "spoofed-host" },
			claimedUid: host.uid,
			claimedDomain: harness.hostOrigin,
		});
		await harness.flushMessages();

		expect(instance.exports).toBeUndefined();
		expect(readLastPostedMessageData(spoofedTrustedHostWindow)).toEqual({
			success: false,
		});

		const serializedProps = { label: "Spoofed" };

		const evilConsumerWindow = createRecordingWindow();
		dispatchForgeFrameRequest({
			targetWindow: harness.hostWindow,
			sourceWindow: evilConsumerWindow,
			origin: "https://evil.example.com",
			name: MESSAGE_NAME.PROPS,
			data: serializedProps,
			claimedUid: host.uid,
			claimedDomain: harness.consumerOrigin,
		});
		await harness.flushMessages();

		expect(hostProps.label).toBe("Original");
		expect(evilConsumerWindow.postMessage).not.toHaveBeenCalled();

		const spoofedTrustedConsumerWindow = createRecordingWindow();
		dispatchForgeFrameRequest({
			targetWindow: harness.hostWindow,
			sourceWindow: spoofedTrustedConsumerWindow,
			origin: harness.consumerOrigin,
			name: MESSAGE_NAME.PROPS,
			data: serializedProps,
			claimedUid: host.uid,
			claimedDomain: harness.consumerOrigin,
		});
		await harness.flushMessages();

		expect(hostProps.label).toBe("Original");
		expect(readLastPostedMessageData(spoofedTrustedConsumerWindow)).toEqual({
			success: false,
		});
	});
});
