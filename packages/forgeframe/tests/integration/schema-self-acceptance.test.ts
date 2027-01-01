/**
 * Integration tests for the one-schema-per-prop rule.
 *
 * Each prop's schema must accept its own output unchanged, because the
 * consumer's trust boundaries and the host validate normalized values with the
 * same schema. Covers coercing and union-accepting schemas, violations at
 * construction and on update, host rejection of values its schema would change,
 * shared presence messages and host defaults.
 */
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { create, prop } from "@/index";
import { forgeFrameError } from "../forgeframe-error";
import { createIframeIntegrationHarness, mountContainer } from "./helpers";

const SELF_ACCEPTANCE_RULE =
	"the prop schema must accept its own output unchanged, because ForgeFrame validates delivered values with the same schema";

interface CyclicNode {
	name: string;
	self?: CyclicNode;
}

describe("One schema per prop", () => {
	it("delivers coerced props through bootstrap and prop sync, and accepts outputs as inputs", async () => {
		const harness = createIframeIntegrationHarness();
		const definitions = { amount: z.coerce.number() };
		const Component = create({
			tag: "coerced-props-sync",
			url: "https://host.example.com/widget",
			props: definitions,
		});
		const instance = Component({ amount: "41" });
		const { host, hostProps } = await harness.renderHost(instance, definitions);
		expect(hostProps.amount).toBe(41);

		const snapshots: unknown[] = [];
		host.onProps((props) => {
			snapshots.push(props.amount);
		});
		await instance.updateProps({ amount: "42" });
		expect(hostProps.amount).toBe(42);
		await instance.updateProps({ amount: 43 });
		expect(hostProps.amount).toBe(43);
		expect(snapshots).toEqual([42, 43]);
	});

	it("converts an ISO string to a Date and delivers a later Date unchanged", async () => {
		const harness = createIframeIntegrationHarness();
		const definitions = {
			startsAt: z
				.union([z.iso.datetime(), z.date()])
				.transform((value) => new Date(value)),
		};
		const Component = create({
			tag: "date-union-props-sync",
			url: "https://host.example.com/widget",
			props: definitions,
		});
		const instance = Component({ startsAt: "2026-11-01T09:00:00.000Z" });
		const { hostProps } = await harness.renderHost(instance, definitions);
		expect(hostProps.startsAt).toBeInstanceOf(Date);
		expect(hostProps.startsAt.toISOString()).toBe("2026-11-01T09:00:00.000Z");

		const next = new Date("2026-12-24T18:30:00.000Z");
		await instance.updateProps({ startsAt: next });
		expect(hostProps.startsAt).toBeInstanceOf(Date);
		expect(hostProps.startsAt.getTime()).toBe(next.getTime());
	});

	it("rejects an update whose value the schema changes again, keeps both snapshots and delivers a later valid update", async () => {
		const harness = createIframeIntegrationHarness();
		// Idempotent below 10; 25 becomes 15, which a second run changes to 5.
		const definitions = {
			amount: z
				.number()
				.transform((value) => (value >= 10 ? value - 10 : value)),
		};
		const Component = create({
			tag: "non-idempotent-update",
			url: "https://host.example.com/widget",
			props: definitions,
		});
		const instance = Component({ amount: 5 });
		const { host, hostProps } = await harness.renderHost(instance, definitions);
		const snapshots: unknown[] = [];
		host.onProps((props) => {
			snapshots.push(props.amount);
		});

		await expect(instance.updateProps({ amount: 25 })).rejects.toThrow(
			forgeFrameError(
				"VALIDATION",
				`Validation failed: amount: ${SELF_ACCEPTANCE_RULE}; the schema changed the value.`,
			),
		);
		expect(hostProps).toEqual({ amount: 5 });
		expect(snapshots).toEqual([]);

		await instance.updateProps({ amount: 12 });
		expect(hostProps.amount).toBe(2);
		expect(snapshots).toEqual([2]);
	});

	it.each([
		["delivered", { sendToHost: true }],
		["consumer-only", { sendToHost: false }],
	])(
		"rejects a wrapped type-changing %s schema at render without creating an iframe",
		async (_label, options) => {
			const container = mountContainer();
			const Component = create({
				tag: `type-changing-${options.sendToHost ? "delivered" : "local"}`,
				url: "https://host.example.com/widget",
				props: {
					// @ts-expect-error a JavaScript caller bypasses the self-acceptance rule
					amount: { schema: z.string().transform(Number), ...options },
				},
			});
			const instance = Component({ amount: "42" });

			await expect(instance.render(container)).rejects.toThrow(
				forgeFrameError(
					"VALIDATION",
					`Validation failed: amount: ${SELF_ACCEPTANCE_RULE}; the schema rejected it: amount: Invalid input: expected string, received number.`,
				),
			);
			expect(container.querySelector("iframe")).toBeNull();
			container.remove();
		},
	);

	it("rejects a received value that the host schema would change, once at the render timeout", async () => {
		const harness = createIframeIntegrationHarness();
		const container = mountContainer();
		const Component = create({
			tag: "host-strips-unknown-fields",
			url: "https://host.example.com/widget",
			props: { profile: z.looseObject({ name: z.string() }) },
			initTimeout: 300,
		});
		const instance = Component({ profile: { name: "Ada", role: "admin" } });
		const errors: string[] = [];
		instance.event.on("error", (error) => {
			errors.push((error as Error).message);
		});
		vi.spyOn(console, "error").mockImplementation(() => {});
		const rendering = instance.render(container);
		void rendering.catch(() => {});
		harness.attachHostToIframe(await harness.waitForIframe(container));

		// Zod objects strip unknown keys, so the host schema would drop `role`.
		const host = harness.bootstrapHost({
			profile: z.object({ name: z.string() }),
		});
		if (!host) throw new Error("Expected a host");
		const reason =
			"Validation failed: profile: value no longer matches its normalized schema output";
		await expect(host.ready).rejects.toThrow(
			forgeFrameError("VALIDATION", reason),
		);
		await expect(rendering).rejects.toThrow(
			forgeFrameError(
				"INIT_TIMEOUT",
				`did not initialize within 300ms. Host initialization failed: ${reason}`,
			),
		);
		expect(errors).toEqual([expect.stringContaining(reason)]);
	});

	it.each([
		["direct", prop.string()],
		["wrapped", { schema: prop.string() }],
	])(
		"rejects an omitted %s required prop with the same message in host bootstrap and updates",
		async (label, entry) => {
			const harness = createIframeIntegrationHarness();
			const container = mountContainer();
			const Component = create({
				tag: `host-required-message-${label}`,
				url: "https://host.example.com/widget",
				props: { title: prop.string().optional(), count: prop.number() },
			});
			vi.spyOn(console, "error").mockImplementation(() => {});

			const missing = Component({ count: 1 });
			const failedRender = missing.render(container);
			void failedRender.catch(() => {});
			harness.attachHostToIframe(await harness.waitForIframe(container));
			const rejectedHost = harness.bootstrapHost({
				title: entry,
				count: prop.number(),
			});
			if (!rejectedHost) throw new Error("Expected a host");
			await expect(rejectedHost.ready).rejects.toThrow(
				forgeFrameError("VALIDATION", "Validation failed: title: Required"),
			);
			await missing.close();
			container.replaceChildren();

			const present = Component({ title: "ready", count: 1 });
			const rendering = present.render(container);
			const { host, hostProps } = await harness.bootstrapIframeHost(container, {
				title: entry,
				count: prop.number(),
			});
			await rendering;
			const hostErrors: string[] = [];
			host.on("error", (error) => {
				hostErrors.push(error.message);
			});

			await expect(present.updateProps({ title: undefined })).rejects.toThrow(
				forgeFrameError("VALIDATION", "Validation failed: title: Required"),
			);
			expect(hostErrors).toEqual(["Validation failed: title: Required"]);
			expect(hostProps.title).toBe("ready");
		},
	);

	it("accepts a default that holds one object under two fields", async () => {
		const harness = createIframeIntegrationHarness();
		const container = mountContainer();
		const address = () => prop.object({ city: prop.string() });
		const shared = { city: "Oslo" };
		const definitions = {
			addresses: prop
				.object({ billing: address(), shipping: address() })
				.default({ billing: shared, shipping: shared }),
		};
		const Component = create({
			tag: "shared-object-default",
			url: "https://host.example.com/widget",
			props: definitions,
		});
		const rendering = Component().render(container);
		const [{ hostProps }] = await Promise.all([
			harness.bootstrapIframeHost(container, definitions),
			rendering,
		]);
		expect(hostProps.addresses).toEqual({
			billing: { city: "Oslo" },
			shipping: { city: "Oslo" },
		});
	});

	it.each([
		["together", (nodes: CyclicNode[]): CyclicNode[] => structuredClone(nodes)],
		[
			"separately",
			(nodes: CyclicNode[]): CyclicNode[] =>
				nodes.map((node) => structuredClone(node)),
		],
	])("accepts a repeated cyclic default copied %s", async (label, copy) => {
		const node: CyclicNode = { name: "loop" };
		node.self = node;
		const seen: CyclicNode[][] = [];
		const Component = create({
			tag: `cyclic-default-copied-${label}`,
			url: "https://host.example.com/widget",
			props: {
				nodes: {
					schema: z
						.custom<CyclicNode[]>()
						.transform(copy)
						.default([node, node]),
					sendToHost: false,
				},
			},
			validate: ({ props }) => {
				seen.push(props.nodes);
			},
		});

		await Component().updateProps({});
		expect(seen).toHaveLength(1);
		expect(seen[0]).toHaveLength(2);
		for (const received of seen[0] ?? []) {
			expect(received.name).toBe("loop");
			expect(received.self).toBe(received);
		}
	});

	it("compares a heavily shared default without repeating work", async () => {
		// 20 objects with about a million paths through them: comparing every
		// path would exceed the test timeout.
		let graph: unknown = { name: "leaf" };
		for (let depth = 0; depth < 20; depth += 1) {
			graph = { left: graph, right: graph };
		}
		const validate = vi.fn();
		const Component = create({
			tag: "heavily-shared-default",
			url: "https://host.example.com/widget",
			props: {
				graph: {
					schema: z
						.custom<unknown>()
						.transform((value) => structuredClone(value))
						.default(graph),
					sendToHost: false,
				},
			},
			validate,
		});

		await Component().updateProps({});
		expect(validate).toHaveBeenCalledOnce();
	});

	it("runs a replaced validate of a nested prop.* schema on both sides", async () => {
		const harness = createIframeIntegrationHarness();
		const refuse = (refused: string) => {
			const id = prop.string();
			const { validate } = id["~standard"];
			Object.assign(id["~standard"], {
				validate: (value: unknown) =>
					value === refused
						? { issues: [{ message: `Refused ${refused}` }] }
						: validate(value),
			});
			return { order: prop.object({ id }) };
		};
		const instance = create({
			tag: "replaced-validate",
			url: "https://host.example.com/widget",
			props: refuse("by-consumer"),
		})({ order: { id: "first" } });
		const { hostProps } = await harness.renderHost(instance, refuse("by-host"));

		for (const refused of ["by-consumer", "by-host"])
			await expect(
				instance.updateProps({ order: { id: refused } }),
			).rejects.toThrow(`order.id: Refused ${refused}`);
		await instance.updateProps({ order: { id: "second" } });
		expect(hostProps.order).toEqual({ id: "second" });
	});

	it("applies the host's default for a prop that the consumer does not know yet", async () => {
		const harness = createIframeIntegrationHarness();
		const onClick = prop.function({ args: [] });
		const instance = create({
			tag: "host-default-applied",
			url: "https://host.example.com/widget",
			props: {
				amount: prop.number(),
				tags: prop.array(prop.string()).optional(),
			},
		})({ amount: 1 });
		const local = vi.fn();
		const { host, hostProps } = await harness.renderHost(instance, {
			amount: prop.number(),
			tags: prop.array(prop.string()).default(() => ["none"]),
			theme: prop.string().default("light"),
			onHelp: onClick.default(() => local),
			note: prop.string().optional(),
		});
		const seen: unknown[] = [];
		host.onProps((props) => void seen.push({ ...props }));

		expect(hostProps).toEqual({
			amount: 1,
			tags: ["none"],
			theme: "light",
			onHelp: expect.any(Function),
		});
		expect(Object.keys(hostProps)).not.toContain("note");
		await (hostProps.onHelp as () => Promise<void>)();
		expect(local).toHaveBeenCalledOnce();

		await instance.updateProps({ tags: ["sent"] });
		await instance.updateProps({ tags: undefined });
		expect(seen).toMatchObject([
			{ amount: 1, tags: ["sent"], theme: "light" },
			{ amount: 1, tags: ["none"], theme: "light" },
		]);
	});

	it("gives the callbacks of a host's default the rules that their types promise", async () => {
		const harness = createIframeIntegrationHarness();
		const instance = create({
			tag: "host-default-callbacks",
			url: "https://host.example.com/widget",
			props: { note: prop.string().optional() },
		})();
		const ask = prop.function({
			args: [prop.string()],
			returns: prop.number(),
		});
		const answer = vi.fn((question: string) => question.length);
		const { host, hostProps } = await harness.renderHost(instance, {
			onAsk: ask.default(() => answer as never),
			nested: prop
				.object({ asks: prop.array(ask), done: prop.function({ args: [] }) })
				.default({ asks: [answer as never], done: () => "dropped" as never }),
			unchecked: prop.any().default(() => () => "raw"),
		});
		const props = hostProps as unknown as {
			onAsk: (...args: unknown[]) => Promise<unknown>;
			nested: { asks: (typeof props.onAsk)[]; done: () => Promise<unknown> };
			unchecked: () => Promise<unknown>;
		};
		const [nestedAsk] = props.nested.asks;

		for (const call of [props.onAsk, nestedAsk]) {
			await expect(call?.("how")).resolves.toBe(3);
			// As in a call that crosses, an extra undefined counts as omitted.
			await expect(call?.("how", undefined)).resolves.toBe(3);
			await expect(call?.(5)).rejects.toThrow(
				forgeFrameError("VALIDATION", "args.0"),
			);
		}
		expect(answer).toHaveBeenCalledTimes(4);
		answer.mockReturnValue("text" as never);
		await expect(props.onAsk("how")).rejects.toThrow(
			forgeFrameError("VALIDATION", "result"),
		);
		await expect(props.nested.done()).resolves.toBeUndefined();
		await expect(props.unchecked()).resolves.toBe("raw");

		// The same function keeps its identity across updates.
		const updated = new Promise<unknown>((resolve) => host.onProps(resolve));
		await instance.updateProps({ note: "new" });
		expect(((await updated) as typeof props).nested.asks[0]).toBe(nestedAsk);
	});

	it("keeps the values of a host's default that could never cross windows", async () => {
		const harness = createIframeIntegrationHarness();
		const instance = create({
			tag: "host-default-local-values",
			url: "https://host.example.com/widget",
		})();
		const rates = new Map([["EUR", 1]]);
		const UNSAFE_JSON = '{"__proto__": {"isAdmin": true}, "name": "Ada"}';
		const home = new URL("https://example.com/");
		// A million paths through 20 objects; each is copied once.
		let graph: Record<string, unknown> = { run: () => "raw" };
		graph.self = graph;
		for (let depth = 0; depth < 20; depth += 1)
			graph = { left: graph, right: graph };
		const { hostProps } = await harness.renderHost(instance, {
			rates: z.instanceof(Map).default(() => rates),
			links: z.custom<{ home: URL }>().default({ home }),
			graph: z.custom<unknown>().default(graph),
			parsed: z.custom<unknown>().default(() => JSON.parse(UNSAFE_JSON)),
		});

		expect(hostProps.rates).toBe(rates);
		expect((hostProps.links as unknown as { home: URL }).home).toBe(home);
		expect(hostProps.parsed).toHaveProperty("name", "Ada");
		expect(hostProps.parsed).not.toHaveProperty("isAdmin");
		let node = hostProps.graph as Record<string, unknown>;
		expect(node.left).toBe(node.right);
		while (node.left) node = node.left as Record<string, unknown>;
		expect(node.self).toBe(node);
		await expect((node.run as () => unknown)()).resolves.toBe("raw");
	});

	it("still rejects a host default that its own schema changes", async () => {
		const harness = createIframeIntegrationHarness();
		const container = mountContainer();
		vi.spyOn(console, "error").mockImplementation(() => {});
		const rendering = create({
			tag: "host-default-not-self-accepting",
			url: "https://host.example.com/widget",
		})().render(container);
		void rendering.catch(() => {});
		harness.attachHostToIframe(await harness.waitForIframe(container));

		const host = harness.bootstrapHost({
			cents: z
				.number()
				.default(1)
				.transform((dollars) => dollars * 100),
		});
		await expect(host?.ready).rejects.toThrow(
			forgeFrameError("VALIDATION", `cents: ${SELF_ACCEPTANCE_RULE}`),
		);
	});
});
