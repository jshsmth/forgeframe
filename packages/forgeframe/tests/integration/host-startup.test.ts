/**
 * Integration tests for explicit host start-up.
 *
 * Exercises public `initHost()` against a real consumer render: argument
 * checks, the consumer allowlist, the component and tag-agnostic forms, the
 * single-start rule, `autoInit: false`, and the narrow `Host` object.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deserializeMessage } from "@/communication/protocol";
import { MESSAGE_NAME } from "@/constants";
import { clearRegisteredComponents } from "@/core/component-registry";
import { create, ForgeFrameError, initHost, isHost, prop } from "@/index";
import { forgeFrameError } from "../forgeframe-error";
import {
	createIframeIntegrationHarness,
	type IframeIntegrationHarness,
} from "./helpers";

const HOST_URL = "https://host.example.com/widget";
const V2_CALL_SHAPE =
	"initHost(Component, { consumerOrigins }) or initHost({ props, consumerOrigins })";
/** initHost() typed loosely, for calls that break its signature on purpose. */
const callInitHost = initHost as (...args: unknown[]) => unknown;

describe("Explicit host start-up", () => {
	let harness: IframeIntegrationHarness;

	beforeEach(() => {
		harness = createIframeIntegrationHarness();
	});

	afterEach(() => {
		// Restore spies before the harness cleans up, so its own restores are not overwritten.
		vi.restoreAllMocks();
	});

	/**
	 * Renders a consumer instance into a fresh container and attaches the
	 * harness host window to its iframe, without starting a host.
	 */
	async function renderConsumer(tag: string, validate = () => {}) {
		const Component = create({
			tag,
			url: HOST_URL,
			props: { amount: prop.number() },
			validate,
		});
		const container = document.createElement("div");
		document.body.append(container);
		const rendering = Component({ amount: 10 }).render(container);
		// Cleanup may cancel this render if an assertion fails first.
		void rendering.catch(() => {});
		const iframe = await harness.waitForIframe(container);
		harness.attachHostToIframe(iframe);
		return { Component, rendering, iframe };
	}

	/** Records the names of messages the host sends to the consumer window. */
	function recordMessagesToConsumer(): string[] {
		const names: string[] = [];
		const forward = harness.consumerWindow.postMessage.bind(
			harness.consumerWindow,
		);
		vi.spyOn(harness.consumerWindow, "postMessage").mockImplementation(
			(data, origin) => {
				const name = deserializeMessage(data)?.name;
				if (name) names.push(name);
				forward(data, origin as string);
			},
		);
		return names;
	}

	/** Reports whether a promise has settled after pending messages flush. */
	async function isSettled(promise: Promise<unknown>): Promise<boolean> {
		let settled = false;
		void promise.then(
			() => {
				settled = true;
			},
			() => {
				settled = true;
			},
		);
		await harness.flushMessages();
		return settled;
	}

	it("never starts a host when create() runs in a matching host window", async () => {
		const tag = "create-starts-nothing";
		const { rendering } = await renderConsumer(tag);
		const sent = recordMessagesToConsumer();
		// Model a separate host bundle that defines the same tag.
		clearRegisteredComponents();

		const HostSide = harness.withHostGlobals(() =>
			create({ tag, url: HOST_URL, props: { amount: prop.number() } }),
		);
		expect(await isSettled(rendering)).toBe(false);
		expect(sent).not.toContain(MESSAGE_NAME.BOOTSTRAP);
		expect(harness.withHostGlobals(() => isHost())).toBe(true);

		const host = harness.bootstrapHost(HostSide);
		if (!host) throw new Error("Expected an explicit host");
		await expect(rendering).resolves.toBeUndefined();
		expect((await host.ready).amount).toBe(10);
	});

	describe("argument checks", () => {
		it.each<{
			label: string;
			call: (component: unknown) => unknown;
			message: string;
			/** Set for shared declaration errors, which name the prop instead. */
			namesCallShape?: false;
		}>([
			{
				label: "a bare call",
				call: () => callInitHost(),
				message: "initHost(Component, { consumerOrigins })",
			},
			{
				label: "a missing consumerOrigins",
				call: (component: unknown) => callInitHost(component, {}),
				message: "initHost() requires consumerOrigins",
			},
			{
				label: "an invalid matcher",
				call: (component: unknown) =>
					callInitHost(component, {
						consumerOrigins: " ",
					}),
				message:
					"initHost() consumerOrigins must be a non-empty origin string, a RegExp, or an array of them. Use initHost(Component, { consumerOrigins })",
			},
			{
				label: "an unknown option",
				call: (component: unknown) =>
					callInitHost(component, {
						consumerOrigins: "*",
						autoStart: true,
					}),
				message: 'initHost() has no option "autoStart". Use initHost(',
			},
			{
				label: "a misspelled option",
				call: (component: unknown) =>
					callInitHost(component, {
						consumerOrigins: "*",
						autoResise: true,
					}),
				message:
					'initHost() has no option "autoResise". Did you mean "autoResize"? Use initHost(',
			},
			{
				label: "a name close to an option that this form does not take",
				call: (component: unknown) =>
					callInitHost(component, { consumerOrigins: "*", prop: {} }),
				message: 'initHost() has no option "prop". Use initHost(',
			},
			{
				label: "a misspelled props option without a component",
				call: () => callInitHost({ consumerOrigins: "*", prop: {} }),
				message: 'initHost() has no option "prop". Did you mean "props"?',
			},
			{
				label: "a v1 definitions map",
				call: () =>
					callInitHost({
						amount: prop.number(),
					}),
				message: 'initHost() has no option "amount". Use initHost(',
			},
			{
				label: "the v1 positional allowlist",
				call: () =>
					callInitHost({ amount: prop.number() }, [
						"https://consumer.example.com",
					]),
				message: "initHost() no longer takes a positional allowlist",
			},
			{
				label: "props passed with a component",
				call: (component: unknown) =>
					callInitHost(component, {
						consumerOrigins: "*",
						props: {},
					}),
				message: "initHost(Component, options) does not take props",
			},
			{
				label: "a function that is not a component",
				call: () =>
					callInitHost(() => undefined, {
						consumerOrigins: "*",
					}),
				message: "initHost() expects a component returned by create()",
			},
			{
				label: "a non-boolean autoInit",
				call: (component: unknown) =>
					callInitHost(component, {
						consumerOrigins: "*",
						autoInit: "no",
					}),
				message:
					"initHost() autoInit must be a boolean. Use initHost(Component, { consumerOrigins })",
			},
			{
				label: "an autoResize that is neither a boolean nor an object",
				call: (component: unknown) =>
					callInitHost(component, {
						consumerOrigins: "*",
						autoResize: "height",
					}),
				message:
					"initHost() autoResize must be a boolean or an object. Use initHost(Component, { consumerOrigins })",
			},
			...(
				[
					[{ width: "yes" }, "initHost() autoResize width must be a boolean."],
					[{ height: 1 }, "initHost() autoResize height must be a boolean."],
					[
						{},
						"initHost() autoResize needs height: true, width: true or both.",
					],
					[
						{ width: false, element: "#card" },
						"initHost() autoResize needs height: true, width: true or both.",
					],
					[
						{ hieght: true },
						'initHost() autoResize has no option "hieght". Did you mean "height"?',
					],
					[
						{ width: true, element: "##card" },
						'initHost() autoResize element must be a CSS selector, but the browser rejects "##card".',
					],
					[
						{ width: true, element: 5 },
						"initHost() autoResize element must be a CSS selector.",
					],
				] as const
			).map(([autoResize, message]) => ({
				label: `the autoResize ${JSON.stringify(autoResize)}`,
				call: (component: unknown) =>
					callInitHost(component, { consumerOrigins: "*", autoResize }),
				message,
			})),
			{
				label: "the removed deferInit option",
				call: (component: unknown) =>
					callInitHost(component, {
						consumerOrigins: "*",
						deferInit: true,
					}),
				message:
					'initHost() option "deferInit" was replaced. Pass autoInit: false, then call host.init() when the host is ready.',
			},
			{
				label: "a third positional argument",
				call: (component: unknown) =>
					callInitHost(
						component,
						{ consumerOrigins: "*" },
						{ deferInit: true },
					),
				message: "initHost() takes a component and one options object",
			},
			{
				label: "a tag-agnostic call without props",
				call: () => callInitHost({ consumerOrigins: "*" }),
				message:
					"initHost() needs props. Pass your prop definitions, or props: 'unchecked' to accept every field without validation.",
				namesCallShape: false,
			},
			{
				label: "props that are another string",
				call: () => callInitHost({ consumerOrigins: "*", props: "any" }),
				message:
					"initHost() props must be a prop definitions object or 'unchecked'.",
			},
			{
				label: "props that are not a definitions object",
				call: () =>
					callInitHost({
						consumerOrigins: "*",
						props: [prop.number()],
					}),
				message:
					"initHost() props must be a prop definitions object or 'unchecked'. Use initHost(Component, { consumerOrigins })",
			},
			{
				label: "props that define a reserved name",
				call: () =>
					callInitHost({
						consumerOrigins: "*",
						// biome-ignore lint/suspicious/noThenProperty: checks the reserved name
						props: { then: prop.function.unchecked() },
					}),
				message:
					'Prop "then" is reserved by ForgeFrame and cannot be defined as a custom prop',
				namesCallShape: false,
			},
		])(
			"rejects $label before sending anything",
			async ({ call, message, namesCallShape }) => {
				const { Component } = await renderConsumer("argument-checks");
				const sent = recordMessagesToConsumer();

				expect(() => harness.withHostGlobals(() => call(Component))).toThrow(
					forgeFrameError("VALIDATION", message),
				);
				if (namesCallShape !== false) {
					expect(() => harness.withHostGlobals(() => call(Component))).toThrow(
						forgeFrameError("VALIDATION", V2_CALL_SHAPE),
					);
				}
				await harness.flushMessages();
				expect(sent).toEqual([]);
				// No host was left active, so a valid start still works.
				expect(harness.bootstrapHost(Component)).not.toBeNull();
			},
		);
	});

	it("ignores option names that are set to undefined", async () => {
		const { Component, rendering } = await renderConsumer("undefined-options");
		const host = harness.withHostGlobals(() =>
			callInitHost(Component, {
				consumerOrigins: "*",
				deferInit: undefined,
				autoStart: undefined,
				props: undefined,
			}),
		);
		expect(host).not.toBeNull();
		await expect(rendering).resolves.toBeUndefined();
	});

	describe("consumer allowlist", () => {
		it("throws for a disallowed consumer origin without sending BOOTSTRAP, then accepts a corrected retry", async () => {
			const { Component, rendering } = await renderConsumer(
				"allowlist-rejection",
			);
			const sent = recordMessagesToConsumer();

			expect(() =>
				harness.bootstrapHost(Component, {
					consumerOrigins: ["https://other-consumer.example.com"],
				}),
			).toThrow(
				forgeFrameError(
					"ORIGIN_REJECTED",
					`Consumer origin "${harness.consumerOrigin}" is not allowed`,
				),
			);
			await harness.flushMessages();
			expect(sent).toEqual([]);

			const host = harness.bootstrapHost(Component);
			await host?.ready;
			await expect(rendering).resolves.toBeUndefined();
		});
		it("admits no consumer with an empty array", async () => {
			const { Component } = await renderConsumer("allowlist-empty");
			const sent = recordMessagesToConsumer();

			expect(() =>
				harness.bootstrapHost(Component, { consumerOrigins: [] }),
			).toThrow(forgeFrameError("ORIGIN_REJECTED", "is not allowed"));
			await harness.flushMessages();
			expect(sent).toEqual([]);
		});
	});

	describe("component form", () => {
		it("throws for a window opened for another tag, then accepts the right component", async () => {
			const { Component, rendering } = await renderConsumer(
				"tag-mismatch-consumer",
			);
			const Other = create({ tag: "tag-mismatch-other", url: HOST_URL });
			const sent = recordMessagesToConsumer();

			expect(() => harness.bootstrapHost(Other)).toThrow(
				forgeFrameError(
					"VALIDATION",
					'initHost() received component "tag-mismatch-other", but this window was opened for "tag-mismatch-consumer"',
				),
			);
			await harness.flushMessages();
			expect(sent).toEqual([]);

			const host = harness.bootstrapHost(Component);
			await host?.ready;
			await expect(rendering).resolves.toBeUndefined();
		});

		it("never calls the component's validate, which is a consumer-only check", async () => {
			const validate = vi.fn();
			const { Component, rendering } = await renderConsumer(
				"validate-on-consumer-only",
				validate,
			);
			expect(validate).toHaveBeenCalledOnce();

			const host = harness.bootstrapHost(Component);
			await expect(host?.ready).resolves.toMatchObject({ amount: 10 });
			await rendering;

			expect(validate).toHaveBeenCalledOnce();
		});
	});

	describe("single start", () => {
		it("throws for a second initHost() while the first is bootstrapping and once it is ready", async () => {
			const { Component, rendering } = await renderConsumer("single-start");

			const host = harness.bootstrapHost(Component);
			if (!host) throw new Error("Expected a host");
			const activeError =
				"A ForgeFrame host is already active in this window; call destroy() first";
			expect(() => harness.bootstrapHost(Component)).toThrow(
				forgeFrameError("VALIDATION", activeError),
			);
			expect(() => harness.bootstrapHost()).toThrow(
				forgeFrameError("VALIDATION", activeError),
			);

			await host.ready;
			await rendering;
			expect(() => harness.bootstrapHost(Component)).toThrow(
				forgeFrameError("VALIDATION", activeError),
			);
		});
	});

	describe("autoInit: false", () => {
		it("holds INIT until init(), and lets an acknowledged hide() land first", async () => {
			const { Component, rendering, iframe } =
				await renderConsumer("auto-init-false");
			const sent = recordMessagesToConsumer();

			const host = harness.bootstrapHost(Component, { autoInit: false });
			if (!host) throw new Error("Expected a deferred host");
			const props = await host.ready;
			for (let read = 0; read < 3; read += 1) void props.amount;
			expect(await isSettled(rendering)).toBe(false);
			expect(sent).not.toContain(MESSAGE_NAME.INIT);

			await host.hide();
			expect(iframe.style.display).toBe("none");

			host.init();
			await expect(rendering).resolves.toBeUndefined();
			expect(iframe.style.display).toBe("none");
			host.init();
			await harness.flushMessages();
			expect(sent.filter((name) => name === MESSAGE_NAME.INIT)).toHaveLength(1);
		});

		it("sends INIT once ready resolves when init() is called first", async () => {
			const { Component, rendering } = await renderConsumer("auto-init-early");
			const sent = recordMessagesToConsumer();

			const host = harness.bootstrapHost(Component, { autoInit: false });
			if (!host) throw new Error("Expected a deferred host");
			host.init();
			expect(sent).not.toContain(MESSAGE_NAME.INIT);
			await host.ready;
			await expect(rendering).resolves.toBeUndefined();
			expect(sent.filter((name) => name === MESSAGE_NAME.INIT)).toHaveLength(1);
		});
	});

	describe("host.getConsumerWindow()", () => {
		it("returns the consumer's window from ready until destroy(), and not for a later host", async () => {
			const { Component, rendering } = await renderConsumer("consumer-window");
			const host = harness.bootstrapHost(Component);
			if (!host) throw new Error("Expected a host");
			expect(host.getConsumerWindow()).toBeNull();

			await host.ready;
			expect(host.getConsumerWindow()).toBe(harness.consumerWindow);
			await rendering;

			harness.withHostGlobals(() => host.destroy());
			expect(host.getConsumerWindow()).toBeNull();

			const next = harness.bootstrapHost(Component);
			if (!next) throw new Error("Expected a second host");
			await next.ready;
			expect(next.getConsumerWindow()).toBe(harness.consumerWindow);
			expect(host.getConsumerWindow()).toBeNull();
		});

		it("returns null when the host's schemas reject the props", async () => {
			await renderConsumer("consumer-window-rejected");
			const host = harness.bootstrapHost({ missing: prop.string() });
			if (!host) throw new Error("Expected a host");

			await expect(host.ready).rejects.toThrow(forgeFrameError("VALIDATION"));
			expect(host.getConsumerWindow()).toBeNull();
		});
	});

	describe("Host object", () => {
		it("exposes only the documented members and defines no window global", async () => {
			const { Component, rendering } = await renderConsumer("narrow-host");

			const host = harness.bootstrapHost(Component);
			if (!host) throw new Error("Expected a host");
			expect(host.tag).toBe("narrow-host");
			expect(Object.keys(host).sort()).toEqual([
				"close",
				"consumerOrigin",
				"destroy",
				"export",
				"focus",
				"getConsumerWindow",
				"getPeerInstances",
				"hide",
				"init",
				"on",
				"onProps",
				"once",
				"ready",
				"reportError",
				"resize",
				"show",
				"tag",
				"uid",
			]);
			expect(Object.isFrozen(host)).toBe(true);
			expect(() =>
				// @ts-expect-error JavaScript callers can pass any event name.
				host.on("resize", () => {}),
			).toThrow(
				new ForgeFrameError(
					"VALIDATION",
					'Host events support "error", "cached" and "restored", not "resize"',
				),
			);
			for (const method of ["on", "once"] as const) {
				expect(() =>
					// @ts-expect-error JavaScript callers can still pass the removed name.
					host[method]("props", () => {}),
				).toThrow(
					new ForgeFrameError(
						"VALIDATION",
						'The host "props" event was removed in ForgeFrame 2; use host.onProps(handler) instead',
					),
				);
			}

			await host.ready;
			await rendering;
			expect(Object.hasOwn(harness.hostWindow, "hostProps")).toBe(false);
		});

		it("reports a rejected start once on on('error'), without an INIT failure", async () => {
			const tag = "host-on-error-rejected-start";
			await renderConsumer(tag);
			const consoleError = vi
				.spyOn(console, "error")
				.mockImplementation(() => {});
			clearRegisteredComponents();
			const StrictHostSide = create({
				tag,
				url: HOST_URL,
				props: { amount: prop.number().min(100) },
			});

			const host = harness.bootstrapHost(StrictHostSide);
			if (!host) throw new Error("Expected a host");
			const errors: unknown[] = [];
			host.on("error", (error) => {
				errors.push(error);
			});
			await expect(host.ready).rejects.toThrow(
				forgeFrameError("VALIDATION", "Number must be >= 100"),
			);
			await harness.flushMessages();

			expect(errors).toEqual([
				forgeFrameError("VALIDATION", "Number must be >= 100"),
			]);
			expect(errors[0]).not.toHaveProperty(
				"message",
				expect.stringContaining("Failed to initialize host component"),
			);
			expect(consoleError).not.toHaveBeenCalledWith(
				"Failed to send init message:",
				expect.anything(),
			);
		});
	});
});
