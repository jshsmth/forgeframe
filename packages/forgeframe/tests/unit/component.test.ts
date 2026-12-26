/**
 * Unit tests for `@/core/component` and host context helpers.
 *
 * Covers component registration, instance lifecycle, dynamic option materialization, and host detection behavior.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { CONTEXT, EVENT } from "@/constants";
import {
	clearComponents,
	create,
	getComponent,
	unregisterComponent,
} from "@/core/component";
import { getComponentOptions } from "@/core/component-registry";
import { getPeerInstances } from "@/core/consumer/peers";
import { prop } from "@/props/prop";
import type { ComponentOptions } from "@/types";
import { forgeFrameError } from "../forgeframe-error";
import { PEER_HOST_ORIGIN, setVerifiedHostOrigin } from "../peer-host-origin";
import { checkRenderValidation } from "../render-validation";

type ConsumerInternals = {
	renderer: {
		context: string;
	};
	transport: {
		hostWindow: Window | null;
	};
	propsPipeline: {
		props: Record<string, unknown>;
	};
	waitForHost: () => Promise<void>;
	prerender: () => Promise<void>;
	open: () => Promise<void>;
	resolveUrl: () => string;
	resolveDimensions: () => { width: number | string; height: number | string };
};

function getConsumerInternals(instance: unknown): ConsumerInternals {
	return instance as ConsumerInternals;
}

/**
 * Returns a component option patch that the types reject, typed as `object` so
 * it can reach create() as an untyped caller's would. A patch the types accept
 * fails to compile here, so each invalid-input row stays invalid.
 */
function rejectedByTypes<T extends object>(
	patch: T &
		([T] extends [Partial<ComponentOptions<Record<string, unknown>>>]
			? never
			: unknown),
): object {
	return patch;
}

describe("Component Creation", () => {
	const initTimeoutRange =
		"Component initTimeout must be a finite number between 0 and 2147483647 milliseconds";
	// Values the types accept, or spread past the excess property check, but
	// the runtime rejects.
	it.each([
		{ patch: { initTimeout: Infinity }, message: initTimeoutRange },
		{ patch: { initTimeout: NaN }, message: initTimeoutRange },
		{ patch: { initTimeout: -1 }, message: initTimeoutRange },
		{ patch: { initTimeout: 2147483648 }, message: initTimeoutRange },
		{
			patch: { cspNonce: "" },
			message: "Component cspNonce must be a non-empty string",
		},
	])(
		"rejects invalid JavaScript configuration before registration: $patch",
		({ patch, message }) => {
			expect(() =>
				create({
					tag: "invalid-runtime-options",
					url: "https://example.com",
					...patch,
				}),
			).toThrow(forgeFrameError("VALIDATION", message));
			expect(getComponent("invalid-runtime-options")).toBeUndefined();
		},
	);
	// Values the types reject too, as untyped JavaScript callers can pass them.
	it.each([
		{
			patch: rejectedByTypes({ url: 123 }),
			message: "Component url must be a string or a function",
		},
		{
			patch: rejectedByTypes({ url: {} }),
			message: "Component url must be a string or a function",
		},
		{
			patch: rejectedByTypes({ tag: ["valid-tag"] }),
			message: 'Invalid component tag "valid-tag"',
		},
		{
			patch: rejectedByTypes({ context: "unsupported" }),
			message: 'Component context must be "iframe" or "popup"',
		},
		{
			patch: rejectedByTypes({ initTimeout: "1000" }),
			message: initTimeoutRange,
		},
	])(
		"rejects invalid JavaScript configuration before registration: $patch",
		({ patch, message }) => {
			const options = {
				tag: "invalid-runtime-options",
				url: "https://example.com",
				...patch,
			};
			expect(() => create(options)).toThrow(
				forgeFrameError("VALIDATION", message),
			);
			expect(getComponent("invalid-runtime-options")).toBeUndefined();
		},
	);
	it.each([0, 2147483647])(
		"accepts the initTimeout bound %d",
		(initTimeout) => {
			expect(() =>
				create({
					tag: `init-timeout-bound-${initTimeout}`,
					url: "https://example.com",
					initTimeout,
				}),
			).not.toThrow();
		},
	);
	it("rejects an invalid render context without allocating resources and permits retry", async () => {
		const Component = create({
			tag: "invalid-render-context",
			url: "https://example.com",
		});
		const instance = Component({});
		const container = document.createElement("div");
		document.body.append(container);
		await expect(
			instance.render(
				container,
				// @ts-expect-error An unsupported render context.
				"unsupported",
			),
		).rejects.toThrow(forgeFrameError("VALIDATION", "Render context"));
		expect(container.children).toHaveLength(0);
		vi.spyOn(getConsumerInternals(instance), "waitForHost").mockResolvedValue(
			undefined,
		);
		await expect(
			instance.render(container, CONTEXT.IFRAME),
		).resolves.toBeUndefined();
		await instance.close();
		container.remove();
	});
	afterEach(() => {
		clearComponents();
	});

	it("should create a component with basic options", () => {
		const MyComponent = create({
			tag: "my-component",
			url: "https://example.com/component",
		});

		expect(typeof MyComponent).toBe("function");
		expect(MyComponent.instances).toEqual([]);
		expect(getComponent("my-component")).toBe(MyComponent);
	});

	it("should allow relative string urls in browser environments", () => {
		const MyComponent = create({
			tag: "relative-url-component",
			url: "/component.html",
		});

		expect(getComponent("relative-url-component")).toBe(MyComponent);
	});

	it.each([
		"javascript:alert(1)",
		"data:text/html,unsafe",
		"blob:https://example.com/id",
	])("should reject unsupported host URL %s", (url) => {
		expect(() =>
			create({ tag: `unsafe-url-${url.split(":")[0]}`, url }),
		).toThrow(
			forgeFrameError("VALIDATION", "Only http: and https: are supported"),
		);
	});

	it("should enforce domain as a host URL allowlist", () => {
		expect(() =>
			create({
				tag: "domain-policy-component",
				url: "https://attacker.example.com/widget",
				hostOrigins: "https://trusted.example.com",
			}),
		).toThrow(
			forgeFrameError(
				"ORIGIN_REJECTED",
				"is not allowed by the component's hostOrigins",
			),
		);
	});

	it("should validate function URLs before rendering them", async () => {
		const DynamicComponent = create({
			tag: "dynamic-unsafe-url-component",
			hostOrigins: "*",
			url: () => "javascript:alert(1)",
		});
		const instance = DynamicComponent({});

		await expect(
			instance.render(document.createElement("div")),
		).rejects.toMatchObject({
			code: "VALIDATION",
			message: expect.stringContaining("Only http: and https: are supported"),
		});
		// Nothing opened, so the instance stays open and can render again.
		expect(DynamicComponent.instances).toEqual([instance]);
	});

	it("should retry rendering after a transient function URL failure", async () => {
		const transientError = new Error("Application state is not ready");
		let ready = false;
		const resolveUrl = vi.fn(() => {
			if (!ready) {
				throw transientError;
			}
			return "https://example.com/component";
		});
		const DynamicComponent = create({
			tag: "retryable-dynamic-url-component",
			hostOrigins: "https://example.com",
			url: resolveUrl,
		});
		const instance = DynamicComponent({});
		const internal = getConsumerInternals(instance);
		const container = document.createElement("div");

		document.body.appendChild(container);
		vi.spyOn(internal, "waitForHost").mockResolvedValue(undefined);

		await expect(instance.render(container)).rejects.toBe(transientError);
		expect(DynamicComponent.instances).toContain(instance);

		ready = true;

		await expect(instance.render(container)).resolves.toBeUndefined();
		expect(resolveUrl).toHaveBeenCalledTimes(2);
	});

	it("should render and update components without custom props definitions", async () => {
		const MyComponent = create({
			tag: "no-custom-props-component",
			url: "https://example.com/component",
		});
		const instance = MyComponent({});
		const internal = getConsumerInternals(instance);
		const container = document.createElement("div");

		document.body.appendChild(container);

		vi.spyOn(internal, "waitForHost").mockResolvedValue(undefined);

		await expect(instance.render(container)).resolves.toBeUndefined();
		internal.transport.hostWindow = null;
		await expect(instance.updateProps({})).resolves.toBeUndefined();

		// Only declared props are normalized; there are no hidden built-ins.
		expect(internal.propsPipeline.props).toEqual({});

		await instance.close();
		container.remove();
	});

	it("should validate required props on render and preserve function props on valid instances", async () => {
		const MyComponent = create({
			tag: "my-component-with-props",
			url: "https://example.com/component",
			props: {
				email: { schema: prop.string() },
				onLogin: prop.function(),
			},
		});
		const onLogin = vi.fn();
		// @ts-expect-error Deliberately omit a required input to exercise the runtime guard.
		const invalidInstance = MyComponent({ onLogin });
		const container = document.createElement("div");

		await expect(invalidInstance.render(container)).rejects.toThrow(
			forgeFrameError("VALIDATION", "Validation failed: email: Required"),
		);

		const instance = MyComponent({
			email: "user@example.com",
			onLogin,
		});
		const internalProps = getConsumerInternals(instance).propsPipeline
			.props as {
			email: string;
			onLogin: typeof onLogin;
		};

		expect(internalProps).toMatchObject({
			email: "user@example.com",
		});
		expect(internalProps.onLogin).toBe(onLogin);
	});

	it("should throw error for invalid tag", () => {
		expect(() =>
			create({
				tag: "Invalid-Tag",
				url: "https://example.com",
			}),
		).toThrow(forgeFrameError("VALIDATION", "Invalid component tag"));
	});

	it("should throw error for missing tag", () => {
		expect(() =>
			create({
				tag: "",
				url: "https://example.com",
			}),
		).toThrow(forgeFrameError("VALIDATION", "Component tag is required"));
	});

	it("should throw error for missing url", () => {
		expect(() =>
			create({
				tag: "my-component",
				url: "",
			}),
		).toThrow(forgeFrameError("VALIDATION", "Component url is required"));
	});

	it.each([
		{ option: "hostOrigins", value: "" },
		{ option: "hostOrigins", value: " " },
		{ option: "peers", value: ["https://partner.example.com", ""] },
		{ option: "peers", value: null },
	] as const)(
		"rejects $option values that would disable its origin policy: $value",
		({ option, value }) => {
			expect(() =>
				create({
					tag: "invalid-domain-matcher-component",
					url: "https://host.example.com/widget",
					// Invalid JavaScript configuration is rejected at runtime.
					...({ [option]: value } as object),
				}),
			).toThrow(
				forgeFrameError(
					"VALIDATION",
					`Component ${option} must be a non-empty origin string, a RegExp, or an array of them`,
				),
			);
		},
	);

	it.each(["hostOrigins", "peers"])(
		"rejects an empty %s array, which would match no origin",
		(option) => {
			expect(() =>
				create({
					tag: "empty-domain-matcher-component",
					url: "https://host.example.com/widget",
					...({ [option]: [] } as object),
				}),
			).toThrow(
				forgeFrameError(
					"VALIDATION",
					`Component ${option} must list at least one origin; an empty array matches none`,
				),
			);
			expect(getComponent("empty-domain-matcher-component")).toBeUndefined();
		},
	);

	it.each([
		{ options: { hostOrigins: "https://Host.example.com" } },
		{ options: { peers: ["https://host.example.com:443"] } },
		{ options: { peers: ["https://*.host.example.com:443"] } },
		{
			options: {
				props: {
					token: {
						schema: prop.string(),
						deliverTo: "https://Host.example.com",
					},
				},
			},
		},
	])("rejects an origin browsers never report in $options", ({ options }) => {
		expect(() =>
			create({
				tag: "non-canonical-origin-component",
				url: "https://host.example.com/widget",
				...(options as object),
			}),
		).toThrow(
			forgeFrameError(
				"VALIDATION",
				"can never match because browsers report it as",
			),
		);
		expect(getComponent("non-canonical-origin-component")).toBeUndefined();
	});

	it("rejects peers: false and names the way to keep discovery off", () => {
		expect(() =>
			create({
				tag: "false-peers-component",
				url: "https://host.example.com/widget",
				...({ peers: false } as object),
			}),
		).toThrow(
			forgeFrameError(
				"VALIDATION",
				'Component peers must be "same-origin" or an origin matcher; omit it to keep peer discovery off',
			),
		);
	});

	it("rejects peers: true with the renamed same-origin value", () => {
		expect(() =>
			create({
				tag: "true-peers-component",
				url: "https://host.example.com/widget",
				...({ peers: true } as object),
			}),
		).toThrow(
			forgeFrameError(
				"VALIDATION",
				'Component peers: true was renamed. Use peers: "same-origin", as deliverTo spells it.',
			),
		);
	});

	it("rejects the removed peerDomains option with its migration", () => {
		expect(() =>
			create({
				tag: "removed-peer-domains-component",
				url: "https://host.example.com/widget",
				...({ peerDomains: "https://partner.example.com" } as object),
			}),
		).toThrow(
			forgeFrameError(
				"VALIDATION",
				'Component option "peerDomains" was removed. Peer discovery is opt-in: set peers: "same-origin" for same-origin peers, or peers: <origin matcher> to also admit those host origins.',
			),
		);
	});

	it("requires domain when url is a function", () => {
		expect(() =>
			// @ts-expect-error A function url requires hostOrigins.
			create({
				tag: "function-url-without-domain",
				url: () => "https://host.example.com/widget",
			}),
		).toThrow(
			forgeFrameError(
				"VALIDATION",
				"Component hostOrigins is required when url is a function: list the host origins the function may return, or pass '*' to trust any http(s) origin.",
			),
		);
		expect(getComponent("function-url-without-domain")).toBeUndefined();
	});

	it.each([
		["a plain object", { ready: true }],
		["a function", () => true],
		["a string", "object"],
	])("rejects %s as the exports schema", (_label, exports) => {
		expect(() =>
			create({
				tag: "invalid-exports-schema",
				url: "https://host.example.com/widget",
				// @ts-expect-error None of these is a Standard Schema.
				exports,
			}),
		).toThrow(
			forgeFrameError(
				"VALIDATION",
				"Component exports must be a Standard Schema, such as prop.object({ ... }) or a Zod object",
			),
		);
		expect(getComponent("invalid-exports-schema")).toBeUndefined();
	});

	it.each([
		[
			"a number",
			1,
			"Component sandbox must be a string of sandbox tokens, or false to write no sandbox attribute",
		],
		[
			"true",
			true,
			"Component sandbox must be a string of sandbox tokens, or false to write no sandbox attribute",
		],
		["an empty string", "", 'Component sandbox must include "allow-scripts"'],
		[
			"no allow-scripts",
			"allow-same-origin allow-forms",
			'Component sandbox must include "allow-scripts"',
		],
		[
			"no allow-same-origin",
			"allow-scripts allow-forms",
			'Component sandbox must include "allow-same-origin"',
		],
	])("rejects a sandbox with %s", (_label, sandbox, message) => {
		expect(() =>
			create({
				tag: "invalid-sandbox-component",
				url: "https://host.example.com/widget",
				...({ sandbox } as object),
			}),
		).toThrow(forgeFrameError("VALIDATION", message));
		expect(getComponent("invalid-sandbox-component")).toBeUndefined();
	});

	it("accepts sandbox tokens in any letter case and ASCII whitespace", () => {
		expect(() =>
			create({
				tag: "mixed-case-sandbox-component",
				url: "https://host.example.com/widget",
				sandbox: "ALLOW-SCRIPTS\tAllow-Same-Origin\nallow-modals",
			}),
		).not.toThrow();
	});

	it.each(["sandbox", "Sandbox", "SANDBOX"])(
		"rejects a static %s iframe attribute and points to the sandbox option",
		(key) => {
			expect(() =>
				create({
					tag: "attribute-sandbox-component",
					url: "https://host.example.com/widget",
					attributes: { [key]: "allow-scripts" } as Record<string, string>,
				}),
			).toThrow(
				forgeFrameError(
					"VALIDATION",
					`Iframe attribute "${key}" is not allowed; set the component's sandbox option instead`,
				),
			);
			expect(getComponent("attribute-sandbox-component")).toBeUndefined();
		},
	);

	it.each([["https://shop.example.com"], [[]], [null]])(
		"rejects the removed allowedConsumerDomains option (%j) with its migration",
		(value) => {
			expect(() =>
				create({
					tag: "removed-allowlist-component",
					url: "https://host.example.com/widget",
					// Invalid JavaScript configuration is rejected at runtime.
					...({ allowedConsumerDomains: value } as object),
				}),
			).toThrow(
				forgeFrameError(
					"VALIDATION",
					'Component option "allowedConsumerDomains" was removed. Pass the allowlist to the host instead: initHost(Component, { consumerOrigins }).',
				),
			);
			expect(getComponent("removed-allowlist-component")).toBeUndefined();
		},
	);

	it.each(["onError", "close", "children"])(
		"omits an undefined reserved definition for %s during declaration",
		(key) => {
			const Component = create({
				tag: `undefined-reserved-${key.toLowerCase()}`,
				url: "https://example.com",
				// @ts-expect-error JavaScript callers may leave an entry undefined.
				props: { [key]: undefined },
			});
			expect(() => Component()).not.toThrow();
		},
	);

	it.each([
		[
			"required",
			true,
			"A prop is required exactly when its schema rejects undefined; use the schema's .optional() to make it optional.",
		],
		[
			"default",
			"light",
			"Use the schema's .default(), or compute the value before passing it.",
		],
		[
			"value",
			() => "computed",
			"Use the schema's .default(), or compute the value before passing it.",
		],
		[
			"decorate",
			({ value }: { value: string }) => value.trim(),
			"Use a schema transform instead, such as prop.string().trim().",
		],
		[
			"hostDecorate",
			({ value }: { value: string }) => value,
			"Transform the value on the host after it is received.",
		],
		[
			"validate",
			() => {},
			"Use a schema refinement, or the component's validate({ props }) option for cross-prop rules.",
		],
		[
			"alias",
			"userTheme",
			"Rename the input to the prop's key before calling the factory.",
		],
		["sameDomain", true, "Use deliverTo: 'same-origin' instead."],
		[
			"trustedDomains",
			["https://a.example"],
			"Use deliverTo with an origin string, a RegExp, or an array of them instead.",
		],
		[
			"serialization",
			"json",
			"ForgeFrame 2 always sends props as JSON; remove the option.",
		],
	])(
		"rejects the removed %s prop option with its replacement before registering",
		(option, value, replacement) => {
			const tag = `removed-prop-option-${option.toLowerCase()}`;
			expect(() =>
				create({
					tag,
					url: "https://example.com",
					props: {
						// @ts-expect-error removed options are unknown wrapped fields; a JavaScript caller may still pass serialization as undefined, which the runtime accepts
						theme: { schema: prop.string(), [option]: value },
					},
				}),
			).toThrow(
				forgeFrameError(
					"VALIDATION",
					`Prop "theme" uses the removed "${option}" option. ${replacement}`,
				),
			);
			expect(getComponent(tag)).toBeUndefined();
		},
	);

	it("keeps its own copy of the options, so later caller changes are ignored", () => {
		const label = { schema: prop.string(), queryParam: "label" as string };
		const options = {
			tag: "copied-options",
			url: "https://example.com/widget",
			props: { label },
		};
		const Component = create(options);
		options.url = "https://attacker.example/widget";
		label.queryParam = "";
		(options.props as Record<string, unknown>).extra = { schema: 1 };
		const instance = Component({ label: "a" });
		expect(getComponentOptions(Component)).toMatchObject({
			url: "https://example.com/widget",
			props: { label: { queryParam: "label" } },
		});
		expect(getComponentOptions(Component)?.props).not.toHaveProperty("extra");
		void instance.close();
	});

	it("keeps its own copy of the origin lists, so later changes cannot widen trust", () => {
		const hostOrigins = ["https://example.com"];
		const peers = ["https://peer.example"];
		const deliverTo = ["https://example.com"];
		const Component = create({
			tag: "copied-origin-lists",
			url: "https://example.com/widget",
			hostOrigins,
			peers,
			props: { secret: { schema: prop.string(), deliverTo } },
		});
		for (const list of [hostOrigins, peers, deliverTo])
			list.push("https://attacker.example");

		expect(getComponentOptions(Component)).toMatchObject({
			hostOrigins: ["https://example.com"],
			peers: ["https://peer.example"],
			props: { secret: { deliverTo: ["https://example.com"] } },
		});
	});

	it("should reject props named then or children and accept host control names", () => {
		expect(() =>
			create({
				tag: "reserved-then-prop",
				url: "https://example.com",
				props: {
					// @ts-expect-error then is a reserved prop name
					// biome-ignore lint/suspicious/noThenProperty: checks the reserved name
					then: prop.function(),
				},
			}),
		).toThrow(
			forgeFrameError(
				"VALIDATION",
				'Prop "then" is reserved by ForgeFrame and cannot be defined as a custom prop',
			),
		);
		expect(() =>
			create({
				tag: "control-named-props",
				url: "https://example.com",
				props: {
					close: prop.function(),
					resize: prop.string(),
					consumerOrigin: prop.string(),
				},
			}),
		).not.toThrow();

		expect(() =>
			create({
				tag: "reserved-children-prop",
				url: "https://example.com",
				props: {
					// @ts-expect-error children is a reserved prop name
					children: prop.any<Record<string, unknown>>(),
				},
			}),
		).toThrow(
			forgeFrameError(
				"VALIDATION",
				'Prop "children" is reserved by ForgeFrame and cannot be defined as a custom prop',
			),
		);
	});

	it("should ignore undeclared inputs named like removed lifecycle callbacks", async () => {
		const callbacks = {
			onClose: vi.fn(),
			onDestroy: vi.fn(),
			onResize: vi.fn(),
			onFocus: vi.fn(),
			onError: vi.fn(),
			cspNonce: "nonce-value",
			timeout: 1,
		};
		const MyComponent = create({
			tag: "lifecycle-callback-values",
			url: "https://example.com/component",
		});

		const instance = MyComponent(callbacks as Record<string, unknown>);
		await instance.resize({ width: 1, height: 1 });
		await instance.close();

		expect(getConsumerInternals(instance).propsPipeline.props).toEqual({});
		for (const callback of Object.values(callbacks)) {
			if (typeof callback === "function")
				expect(callback).not.toHaveBeenCalled();
		}
	});

	it("should throw error for duplicate tag", () => {
		create({
			tag: "duplicate-tag",
			url: "https://example.com",
		});

		expect(() =>
			create({
				tag: "duplicate-tag",
				url: "https://example.com",
			}),
		).toThrow(forgeFrameError("VALIDATION", "already registered"));
	});

	it("should support custom dimensions", () => {
		const MyComponent = create({
			tag: "sized-component",
			url: "https://example.com",
			dimensions: { width: 400, height: 300 },
		});
		const instance = MyComponent({});
		const resolvedDimensions =
			getConsumerInternals(instance).resolveDimensions();

		expect(resolvedDimensions).toEqual({ width: 400, height: 300 });
	});

	it("should materialize function dimensions options from the latest normalized props", async () => {
		const DynamicDimensionsComponent = create({
			tag: "dynamic-dimensions-component",
			url: "https://example.com",
			props: {
				height: { schema: prop.number() },
			},
			dimensions: (props) => ({ width: "100%", height: props.height }),
		});
		const instance = DynamicDimensionsComponent({ height: 420 });
		const internal = getConsumerInternals(instance);

		expect(internal.propsPipeline.props.height).toBe(420);
		expect(internal.resolveDimensions()).toEqual({
			width: "100%",
			height: 420,
		});

		await instance.updateProps({ height: 560 });

		expect(internal.propsPipeline.props.height).toBe(560);
		expect(internal.resolveDimensions()).toEqual({
			width: "100%",
			height: 560,
		});
	});
});

describe("Component Instance", () => {
	it("adds a message listener only when an instance opens host content", async () => {
		const addEventListener = vi.spyOn(window, "addEventListener");
		const messageListenerCount = () =>
			addEventListener.mock.calls.filter(([type]) => type === "message").length;
		const Component = create({
			tag: "lazy-message-listener-component",
			url: "https://host.example.com/widget",
			initTimeout: 50,
		});

		const unrendered = Component();
		const instance = Component();
		expect(messageListenerCount()).toBe(0);

		const container = document.createElement("div");
		document.body.append(container);
		const rendering = instance.render(container).catch(() => undefined);
		await vi.waitFor(() => expect(messageListenerCount()).toBe(1));
		await rendering;
		await unrendered.close();
		container.remove();
	});

	afterEach(() => {
		clearComponents();
	});

	it("should validate schema inputs before invoking output-typed callbacks", () => {
		const resolveUrl = vi.fn(
			(props: { amount: number }) =>
				`https://example.com/amount/${props.amount.toFixed(0)}`,
		);
		const validate = vi.fn((_options: { props: { amount: number } }) => {});
		const CoercedComponent = create({
			tag: "coerced-callback-component",
			hostOrigins: "https://example.com",
			url: resolveUrl,
			props: { amount: { schema: z.coerce.number() } },
			validate,
		});

		const instance = CoercedComponent({ amount: "42" });

		expect(resolveUrl).not.toHaveBeenCalled();
		expect(() => checkRenderValidation(instance)).not.toThrow();
		expect(validate).toHaveBeenCalledWith({
			props: expect.objectContaining({ amount: 42 }),
		});
		expect(getConsumerInternals(instance).resolveUrl()).toBe(
			"https://example.com/amount/42",
		);
	});

	it("should retain deferred schema errors until a valid prop update", async () => {
		const DeferredFailureComponent = create({
			tag: "stable-deferred-normalization-error-component",
			url: "https://example.com/deferred-normalization-error",
			props: {
				targetUrl: z.string().url(),
				label: prop.string().default("fallback"),
			},
		});
		const instance = DeferredFailureComponent({ targetUrl: "not-a-url" });

		expect(() => checkRenderValidation(instance)).toThrow(
			forgeFrameError("VALIDATION", "Invalid URL"),
		);
		expect(() => checkRenderValidation(instance)).toThrow(
			forgeFrameError("VALIDATION", "Invalid URL"),
		);
		await expect(instance.updateProps({ label: "still" })).rejects.toThrow(
			forgeFrameError("VALIDATION", "Invalid URL"),
		);

		await expect(
			instance.updateProps({ targetUrl: "https://safe.example.com/widget" }),
		).resolves.toBeUndefined();
		expect(() => checkRenderValidation(instance)).not.toThrow();
		expect(getConsumerInternals(instance).propsPipeline.props).toMatchObject({
			targetUrl: "https://safe.example.com/widget",
			label: "fallback",
		});
	});

	it("should defer a throwing schema default to render", async () => {
		const failure = new Error("no default id");
		const factory = vi.fn((): string => {
			throw failure;
		});
		const ThrowingDefaultComponent = create({
			tag: "throwing-default-factory-component",
			url: "https://example.com/throwing-default",
			props: { id: prop.string().default(factory) },
		});

		const instance = ThrowingDefaultComponent();

		expect(() => checkRenderValidation(instance)).toThrow(failure);
		await expect(
			instance.updateProps({ id: "supplied" }),
		).resolves.toBeUndefined();
		expect(() => checkRenderValidation(instance)).not.toThrow();
	});

	it("should normalize direct schema defaults exactly once before callbacks", () => {
		const validate = vi.fn((_options: { props: { amount: number } }) => {});
		const DefaultedCoercedComponent = create({
			tag: "defaulted-coerced-callback-component",
			url: "https://example.com/defaulted-coerced",
			props: { amount: { schema: z.coerce.number().default(42) } },
			validate,
		});

		const instance = DefaultedCoercedComponent({});

		expect(() => checkRenderValidation(instance)).not.toThrow();
		expect(validate).toHaveBeenCalledWith({
			props: expect.objectContaining({ amount: 42 }),
		});
	});

	it("should revalidate retained mutable schema inputs before rendering", async () => {
		const safeOrigin = "https://safe.example.com";
		const target = new URL(`${safeOrigin}/component`);
		const MutableUrlComponent = create({
			tag: "mutable-url-schema-component",
			url: (props) => props.target.href,
			hostOrigins: safeOrigin,
			props: {
				target: z
					.instanceof(URL)
					.refine((value) => value.origin === safeOrigin, "Unsafe URL origin"),
			},
		});
		const instance = MutableUrlComponent({ target });

		expect(() => checkRenderValidation(instance)).not.toThrow();
		target.href = "https://attacker.example.com/component";

		await expect(
			instance.render(document.createElement("div")),
		).rejects.toThrow(forgeFrameError("VALIDATION", "Unsafe URL origin"));
	});

	it("should recheck time-varying schema policies at trust boundaries", () => {
		const allowedOrigins = new Set(["https://safe.example.com"]);
		const PolicyComponent = create({
			tag: "time-varying-schema-policy-component",
			hostOrigins: "https://safe.example.com",
			url: (props) => props.targetUrl,
			props: {
				targetUrl: z
					.string()
					.refine(
						(value) => allowedOrigins.has(new URL(value).origin),
						"URL origin is no longer allowed",
					),
			},
		});
		const instance = PolicyComponent({
			targetUrl: "https://safe.example.com/component",
		});

		expect(() => checkRenderValidation(instance)).not.toThrow();
		allowedOrigins.clear();

		expect(() => checkRenderValidation(instance)).toThrow(
			forgeFrameError("VALIDATION", "URL origin is no longer allowed"),
		);
	});

	it("should recheck mutable output-compatible defaults", () => {
		const safeOrigin = "https://safe.example.com";
		const sharedDefault = { href: `${safeOrigin}/component` };
		const DefaultPolicyComponent = create({
			tag: "mutable-default-policy-component",
			hostOrigins: safeOrigin,
			url: (props) => props.target.href,
			props: {
				target: {
					schema: z
						.object({
							href: z
								.string()
								.refine(
									(value) => new URL(value).origin === safeOrigin,
									"Unsafe default target",
								),
						})
						.default(sharedDefault),
				},
			},
		});
		const instance = DefaultPolicyComponent({});
		const normalizedDefault = getConsumerInternals(instance).propsPipeline.props
			.target as { href: string };
		normalizedDefault.href = "https://attacker.example.com/component";

		expect(() => checkRenderValidation(instance)).toThrow(
			forgeFrameError("VALIDATION", "Unsafe default target"),
		);
	});

	it("should recheck mutable normalized values", async () => {
		const safeOrigin = "https://safe.example.com";
		const PolicyComponent = create({
			tag: "mutable-normalized-policy-component",
			hostOrigins: safeOrigin,
			url: (props) => props.target.href,
			props: {
				target: z.object({
					href: z
						.string()
						.refine(
							(value) => new URL(value).origin === safeOrigin,
							"Unsafe normalized target",
						),
				}),
				label: z.string().optional(),
			},
		});
		const normalizedTarget = (instance: ReturnType<typeof PolicyComponent>) =>
			getConsumerInternals(instance).propsPipeline.props.target as {
				href: string;
				elevated?: boolean;
			};

		const renderInstance = PolicyComponent({
			target: { href: `${safeOrigin}/eligible` },
		});
		expect(() => checkRenderValidation(renderInstance)).not.toThrow();
		normalizedTarget(renderInstance).href =
			"https://attacker.example.com/eligible";
		expect(() => checkRenderValidation(renderInstance)).toThrow(
			forgeFrameError("VALIDATION", "Unsafe normalized target"),
		);

		const updateInstance = PolicyComponent({
			target: { href: `${safeOrigin}/update` },
		});
		normalizedTarget(updateInstance).href =
			"https://attacker.example.com/update";
		await expect(
			updateInstance.updateProps({ label: "updated" }),
		).rejects.toThrow(
			forgeFrameError("VALIDATION", "Unsafe normalized target"),
		);

		const strippedFieldInstance = PolicyComponent({
			target: { href: `${safeOrigin}/stripped-field` },
		});
		normalizedTarget(strippedFieldInstance).elevated = true;
		expect(() => checkRenderValidation(strippedFieldInstance)).toThrow(
			forgeFrameError(
				"VALIDATION",
				"value no longer matches its normalized schema output",
			),
		);
	});

	it("should recheck normalized values mutated during render callbacks", async () => {
		const safeOrigin = "https://safe.example.com";
		const RenderComponent = create({
			tag: "render-mutated-normalized-policy-component",
			hostOrigins: safeOrigin,
			url: (props) => props.target.href,
			props: {
				target: z.object({
					href: z
						.string()
						.refine(
							(value) => new URL(value).origin === safeOrigin,
							"Unsafe normalized render target",
						),
				}),
			},
		});
		const instance = RenderComponent({
			target: { href: `${safeOrigin}/render` },
		});
		const container = document.createElement("div");
		document.body.appendChild(container);

		instance.event.once(EVENT.RENDER, () => {
			(
				getConsumerInternals(instance).propsPipeline.props.target as {
					href: string;
				}
			).href = "https://attacker.example.com/render";
		});

		await expect(instance.render(container)).rejects.toThrow(
			forgeFrameError("VALIDATION", "Unsafe normalized render target"),
		);
		expect(container.querySelectorAll("iframe")).toHaveLength(0);
		container.remove();
	});

	it("should call component validate on render and updateProps", async () => {
		const validate = vi.fn();
		const MyComponent = create({
			tag: "validate-option-component",
			url: "https://example.com",
			props: {
				amount: { schema: prop.number() },
			},
			validate,
		});

		const instance = MyComponent({ amount: 10 });
		const container = document.createElement("div");
		document.body.appendChild(container);

		const instanceInternal = getConsumerInternals(instance);

		vi.spyOn(instanceInternal, "prerender").mockResolvedValue(undefined);
		vi.spyOn(instanceInternal, "open").mockResolvedValue(undefined);
		vi.spyOn(instanceInternal, "waitForHost").mockResolvedValue(undefined);

		await instance.render(container);
		await instance.updateProps({ amount: 20 });

		expect(validate).toHaveBeenCalledTimes(2);
		expect(validate).toHaveBeenNthCalledWith(1, {
			props: expect.objectContaining({ amount: 10 }),
		});
		expect(validate).toHaveBeenNthCalledWith(2, {
			props: expect.objectContaining({ amount: 20 }),
		});

		container.remove();
	});

	it.each([
		["resolves", () => Promise.resolve()],
		["rejects", () => Promise.reject(new Error("too late"))],
	])(
		"refuses a component validate whose promise %s",
		async (_kind, validate) => {
			const unhandled = vi.fn();
			process.on("unhandledRejection", unhandled);
			const MyComponent = create({
				tag: "async-validate-component",
				url: "https://example.com",
				props: { amount: prop.number() },
				validate,
			});
			const instance = MyComponent({ amount: 10 });
			const container = document.createElement("div");
			document.body.appendChild(container);
			const rejection = forgeFrameError(
				"VALIDATION",
				'Component "async-validate-component" validate() must be synchronous',
			);

			await expect(instance.render(container)).rejects.toThrow(rejection);
			expect(container.querySelector("iframe")).toBeNull();
			await expect(instance.updateProps({ amount: 20 })).rejects.toThrow(
				rejection,
			);

			await new Promise((resolve) => setTimeout(resolve));
			process.off("unhandledRejection", unhandled);
			expect(unhandled).not.toHaveBeenCalled();
			container.remove();
		},
	);

	it("should open the updated url origin when props change before the first render", async () => {
		const DynamicUrlComponent = create({
			tag: "dynamic-origin-trust-component",
			hostOrigins: [
				"https://origin-a.example.com",
				"https://origin-b.example.com",
			],
			url: (props) => props.targetUrl,
			props: {
				targetUrl: { schema: prop.string() },
			},
		});

		const instance = DynamicUrlComponent({
			targetUrl: "https://origin-a.example.com/widget",
		});

		await instance.updateProps({
			targetUrl: "https://origin-b.example.com/widget",
		});

		const container = document.createElement("div");
		document.body.appendChild(container);

		const instanceInternal = getConsumerInternals(instance);

		vi.spyOn(instanceInternal, "waitForHost").mockResolvedValue(undefined);
		await instance.render(container);

		expect(container.querySelector("iframe")?.src).toBe(
			"https://origin-b.example.com/widget",
		);

		await instance.close();
		container.remove();
	});

	it("should resolve a dynamic host URL once and reuse it for the complete render", async () => {
		const firstOrigin = "https://origin-a.example.com";
		const secondOrigin = "https://origin-b.example.com";
		const resolveDynamicUrl = vi.fn(() => `${firstOrigin}/widget`);
		const DynamicUrlComponent = create({
			tag: "dynamic-url-render-snapshot-component",
			url: resolveDynamicUrl,
			hostOrigins: [firstOrigin, secondOrigin],
		});
		const instance = DynamicUrlComponent({});
		const container = document.createElement("div");
		document.body.appendChild(container);
		const instanceInternal = getConsumerInternals(instance);

		resolveDynamicUrl.mockClear();
		resolveDynamicUrl
			.mockReturnValueOnce(`${firstOrigin}/widget`)
			.mockReturnValue(`${secondOrigin}/widget`);
		vi.spyOn(instanceInternal, "waitForHost").mockResolvedValue(undefined);

		await instance.render(container);

		expect(resolveDynamicUrl).toHaveBeenCalledTimes(1);
		expect(container.querySelector("iframe")?.src).toBe(
			`${firstOrigin}/widget`,
		);

		await instance.close();
		container.remove();
	});

	it("should apply idle updateProps synchronously before awaiting", async () => {
		const DynamicUrlComponent = create({
			tag: "dynamic-origin-sync-update-component",
			hostOrigins: [
				"https://origin-a.example.com",
				"https://origin-b.example.com",
			],
			url: (props) => props.targetUrl,
			props: {
				targetUrl: { schema: prop.string() },
			},
		});

		const instance = DynamicUrlComponent({
			targetUrl: "https://origin-a.example.com/widget",
		});

		const pendingUpdate = instance.updateProps({
			targetUrl: "https://origin-b.example.com/widget",
		});

		const resolvedUrlAfterUpdateCall =
			getConsumerInternals(instance).resolveUrl();

		expect(resolvedUrlAfterUpdateCall).toBe(
			"https://origin-b.example.com/widget",
		);
		await pendingUpdate;
	});

	it("should reject url origin changes after render", async () => {
		const DynamicUrlComponent = create({
			tag: "dynamic-origin-after-render-component",
			hostOrigins: [
				"https://origin-a.example.com",
				"https://origin-b.example.com",
			],
			url: (props) => props.targetUrl,
			props: {
				targetUrl: { schema: prop.string() },
			},
		});

		const instance = DynamicUrlComponent({
			targetUrl: "https://origin-a.example.com/widget",
		});

		const container = document.createElement("div");
		document.body.appendChild(container);

		const instanceInternal = getConsumerInternals(instance);

		vi.spyOn(instanceInternal, "waitForHost").mockResolvedValue(undefined);
		await instance.render(container);

		await expect(
			instance.updateProps({
				targetUrl: "https://origin-b.example.com/widget",
			}),
		).rejects.toThrow(
			forgeFrameError(
				"ORIGIN_REJECTED",
				"Cannot change component URL origin after render",
			),
		);

		instanceInternal.transport.hostWindow = null;
		await expect(instance.updateProps({})).resolves.toBeUndefined();

		const resolvedUrlAfterFailedUpdate = instanceInternal.resolveUrl();
		expect(resolvedUrlAfterFailedUpdate).toBe(
			"https://origin-a.example.com/widget",
		);

		await instance.close();
		container.remove();
	});
});

describe("Component Registry", () => {
	afterEach(() => {
		clearComponents();
	});

	describe("unregisterComponent", () => {
		it("should remove a component from the registry", () => {
			const ToUnregister = create({
				tag: "to-unregister",
				url: "https://example.com",
			});

			expect(getComponent("to-unregister")).toBe(ToUnregister);

			unregisterComponent("to-unregister");

			expect(getComponent("to-unregister")).toBeUndefined();
		});

		it("should not throw when unregistering non-existent component", () => {
			expect(() => unregisterComponent("does-not-exist")).not.toThrow();
		});

		it("should allow re-registering a component after unregistration", () => {
			create({
				tag: "re-register-test",
				url: "https://example.com/first",
			});

			unregisterComponent("re-register-test");

			// Should not throw - can register again
			const NewComponent = create({
				tag: "re-register-test",
				url: "https://example.com/second",
			});

			expect(getComponent("re-register-test")).toBe(NewComponent);
		});
	});
});

describe("Host Context Detection", () => {
	afterEach(() => {
		clearComponents();
	});

	describe("Component peer discovery", () => {
		it("should exclude unregistered tags from allTags sibling lookup", async () => {
			const AlphaComponent = create({
				tag: "peer-index-unregister-alpha",
				peers: "same-origin",
				url: "https://example.com/peer-index-unregister-alpha",
			});
			const BetaComponent = create({
				tag: "peer-index-unregister-beta",
				peers: "same-origin",
				url: "https://example.com/peer-index-unregister-beta",
			});

			const alphaPrimary = AlphaComponent({});
			const betaSibling = BetaComponent({});
			setVerifiedHostOrigin(PEER_HOST_ORIGIN, alphaPrimary, betaSibling);

			const siblingsBeforeUnregister = getPeerInstances({
				uid: alphaPrimary.uid,
				tag: "peer-index-unregister-alpha",
				peers: "same-origin",
				hostOrigin: PEER_HOST_ORIGIN,
				allTags: true,
			});
			expect(
				siblingsBeforeUnregister.some(
					(sibling) => sibling.uid === betaSibling.uid,
				),
			).toBe(true);

			unregisterComponent("peer-index-unregister-beta");

			const siblingsAfterUnregister = getPeerInstances({
				uid: alphaPrimary.uid,
				tag: "peer-index-unregister-alpha",
				peers: "same-origin",
				hostOrigin: PEER_HOST_ORIGIN,
				allTags: true,
			});
			expect(
				siblingsAfterUnregister.some(
					(sibling) => sibling.uid === betaSibling.uid,
				),
			).toBe(false);

			await Promise.all([alphaPrimary.close(), betaSibling.close()]);
		});
	});
});
