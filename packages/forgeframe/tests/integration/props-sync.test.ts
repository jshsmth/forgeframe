/**
 * Integration test covering post-connect prop synchronization.
 *
 * Verifies that `instance.updateProps()` updates the host snapshot, removes
 * omitted optional keys from `hostProps`, and notifies subscribers once.
 */
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { clearRegisteredComponents } from "@/core/component-registry";
import { getHost } from "@/core/host/bootstrap";
import { create, prop } from "@/index";
import type { InferPropsInput, PropsDefinition } from "@/types";
import type {
	CheckedPropsDefinition,
	InferablePropsDefinition,
} from "@/types/runtime";
import { forgeFrameError } from "../forgeframe-error";
import { createIframeIntegrationHarness } from "./helpers";

type SyncProps = {
	title: string;
	optionalNote?: string;
};

const SYNC_PROP_DEFINITIONS: PropsDefinition<SyncProps> = {
	title: { schema: prop.string() },
	optionalNote: { schema: prop.string().optional() },
};

/** Renders `input` and starts a host from the same definitions. */
async function renderWith<const D extends InferablePropsDefinition>(
	definitions: D & CheckedPropsDefinition<D>,
	input: InferPropsInput<D>,
) {
	const harness = createIframeIntegrationHarness();
	const Component = create<D>({
		tag: "props-sync",
		url: "https://host.example.com/widget",
		props: definitions,
	});
	const instance = Component(input);
	const rendered = await harness.renderHost<D>(instance, definitions);
	return { harness, instance, ...rendered };
}

describe("Props sync integration", () => {
	it("rejects readiness when a bootstrap observer destroys the host", async () => {
		const harness = createIframeIntegrationHarness();
		const definitions = { amount: prop.number() };
		const instance = create({
			tag: "integration-bootstrap-observer-destroy",
			url: "https://host.example.com/widget",
			props: definitions,
		})({ amount: 1 });
		const container = document.createElement("div");
		document.body.append(container);
		const rendering = instance.render(container);
		void rendering.catch(() => undefined);
		const iframe = await harness.waitForIframe(container);
		harness.attachHostToIframe(iframe);
		const host = harness.bootstrapHost(definitions);
		if (!host) throw new Error("Missing initial host");
		const unsubscribe = host.onProps(() => {
			unsubscribe();
			harness.withHostGlobals(() => host.destroy());
		});
		await expect(host.ready).rejects.toThrow(
			forgeFrameError("CLOSED", "Host destroyed before bootstrap completed"),
		);
		expect(getHost()).toBeNull();
		await instance.close();
		await expect(rendering).rejects.toThrow(
			forgeFrameError("CANCELLED", "was closed before rendering completed"),
		);
		expect(container.querySelector("iframe")).toBeNull();
	});

	it("discards consumer-only and undeclared fields from a stale consumer's bootstrap and updates", async () => {
		const harness = createIframeIntegrationHarness();
		// The stale consumer still sends fields the current host declares private.
		const Component = create({
			tag: "integration-stale-private-props",
			url: "https://host.example.com/widget",
			props: {
				title: prop.string(),
				local: z.unknown(),
				constructor: z.unknown(),
				extra: prop.string(),
			},
		});
		const localSchema = z.string().refine(() => {
			throw new Error("Consumer-only validation must stay local");
		});
		const definitions = {
			title: prop.string(),
			local: { schema: localSchema, sendToHost: false },
			constructor: { schema: prop.string(), sendToHost: false },
		};
		const instance = Component({
			title: "initial",
			local: { private: "invalid for the host schema" },
			constructor: 42,
			extra: "undeclared initial",
		});
		const { host, hostProps } = await harness.renderHost(instance, definitions);
		expect(hostProps).toStrictEqual({ title: "initial" });
		const snapshots: unknown[] = [];
		host.onProps((props) => {
			snapshots.push(props);
		});
		await instance.updateProps({
			title: "updated",
			local: "valid but private",
			constructor: "also private",
			extra: "undeclared update",
		});
		expect(hostProps).toStrictEqual({ title: "updated" });
		expect(snapshots).toEqual([{ title: "updated" }]);
	});

	it("keeps accepting updates after the host has refused many with new callbacks", async () => {
		const harness = createIframeIntegrationHarness();
		const instance = create({
			tag: "integration-refused-callbacks",
			url: "https://host.example.com/widget",
			props: { amount: prop.number(), onPick: prop.array(prop.any()) },
		})({ amount: 1, onPick: [] });
		const { hostProps } = await harness.renderHost(instance, {
			amount: prop.number().min(0),
			onPick: prop.array(prop.any()),
		});
		// The pool for callbacks of updates with an unknown outcome holds 1,000.
		const callbacks = () => Array.from({ length: 400 }, () => () => "new");
		for (let round = 0; round < 3; round++)
			await expect(
				instance.updateProps({ amount: -1, onPick: callbacks() }),
			).rejects.toThrow(forgeFrameError("VALIDATION", "Number must be >= 0"));

		await instance.updateProps({ amount: 2, onPick: callbacks() });

		expect(hostProps.amount).toBe(2);
		await expect(
			(hostProps.onPick as Array<() => Promise<string>>)[399]?.(),
		).resolves.toBe("new");
	});

	it("preserves host snapshots on host-side rejection and continues the queued update", async () => {
		const harness = createIframeIntegrationHarness();
		const Component = create({
			tag: "integration-host-validation-recovery",
			url: "https://host.example.com/widget",
			props: { amount: prop.number() },
		});
		const instance = Component({ amount: 1 });
		const { host, hostProps } = await harness.renderHost(instance, {
			amount: prop.number().min(0),
		});
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const snapshots: number[] = [];
		const rejectedSnapshots: unknown[] = [];
		host.onProps(({ amount }) => {
			snapshots.push(amount);
		});
		host.on("error", () => {
			rejectedSnapshots.push({ ...hostProps });
		});

		const rejected = expect(
			instance.updateProps({ amount: -1 }),
		).rejects.toThrow(forgeFrameError("VALIDATION", "Number must be >= 0"));
		const next = instance.updateProps({ amount: 2 });
		await rejected;
		await next;
		expect(rejectedSnapshots).toEqual([{ amount: 1 }]);
		expect(snapshots).toEqual([2]);
		expect(hostProps).toEqual({ amount: 2 });
	});

	it.each(["replace", "duplicate"] as const)(
		"preserves host prop subscriber registration identity during %s",
		async (action) => {
			const definitions = { title: prop.string() };
			const { instance, host } = await renderWith(definitions, {
				title: "initial",
			});
			const later = vi.fn();
			let laterSubscription: () => void;
			const earlierSubscription = host.onProps(() => {
				earlierSubscription();
				if (action === "replace") laterSubscription();
				laterSubscription = host.onProps(later);
			});
			laterSubscription = host.onProps(later);
			await instance.updateProps({ title: "first" });
			const initialCalls = action === "replace" ? 0 : 1;
			expect(later).toHaveBeenCalledTimes(initialCalls);
			await instance.updateProps({ title: "second" });
			expect(later).toHaveBeenCalledTimes(initialCalls + 1);
			expect(later).toHaveBeenLastCalledWith({ title: "second" });
		},
	);

	it.each(["cancel", "destroy"] as const)(
		"skips host prop subscribers removed before their turn by %s",
		async (action) => {
			const definitions = { title: prop.string() };
			const { harness, instance, host } = await renderWith(definitions, {
				title: "initial",
			});
			let laterSubscription: () => void;
			host.onProps(() => {
				if (action === "destroy") harness.withHostGlobals(() => host.destroy());
				else laterSubscription();
			});
			const later = vi.fn();
			laterSubscription = host.onProps(later);
			await instance.updateProps({ title: "updated" });
			expect(later).not.toHaveBeenCalled();
		},
	);

	it("acknowledges updates while a subscriber is pending and stops delivery after cancellation", async () => {
		const definitions = { title: prop.string() };
		const { harness, instance, host, hostProps } = await renderWith(
			definitions,
			{ title: "initial" },
		);
		let rejectSubscriber!: (error: Error) => void;
		const pending = new Promise<void>((_resolve, reject) => {
			rejectSubscriber = reject;
		});
		const cancelledSnapshots: string[] = [];
		const liveSnapshots: string[] = [];
		const subscription = host.onProps(({ title }) => {
			cancelledSnapshots.push(title);
			return pending;
		});
		host.onProps(({ title }) => {
			liveSnapshots.push(title);
		});
		await instance.updateProps({ title: "first" });
		expect(hostProps.title).toBe("first");
		subscription();
		subscription();
		const failure = new Error("cancelled subscriber rejected");
		const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
		rejectSubscriber(failure);
		await harness.flushMessages();
		expect(log).toHaveBeenCalledWith("Error in props handler:", failure);
		await instance.updateProps({ title: "second" });
		expect(cancelledSnapshots).toEqual(["first"]);
		expect(liveSnapshots).toEqual(["first", "second"]);
		expect(hostProps).toEqual({ title: "second" });
	});

	it("withholds consumer-only and origin-restricted props during bootstrap and later updates", async () => {
		const harness = createIframeIntegrationHarness();
		const definitions = {
			title: prop.string(),
			local: { schema: prop.string().optional(), sendToHost: false },
			sameOrigin: {
				schema: prop.string().optional(),
				deliverTo: "same-origin",
			},
			restricted: {
				schema: prop.string().optional(),
				deliverTo: ["https://other.example.com"],
			},
		};
		const validate = vi.fn();
		const Component = create({
			tag: "integration-private-prop-delivery",
			url: "https://host.example.com/widget",
			props: definitions,
			validate,
		});
		const instance = Component({
			title: "initial",
			local: "local secret",
			sameOrigin: "same-origin secret",
			restricted: "restricted secret",
		});
		// A host without definitions exposes anything the consumer wrongly sends.
		const { host, hostProps } = await harness.renderHost(instance);
		expect(hostProps).toStrictEqual({ title: "initial" });
		const snapshots: unknown[] = [];
		host.onProps((props) => {
			snapshots.push(props);
		});
		await instance.updateProps({
			title: "updated",
			local: "next local",
			sameOrigin: "next same-origin",
			restricted: "next restricted",
		});
		expect(hostProps).toStrictEqual({ title: "updated" });
		expect(snapshots).toEqual([{ title: "updated" }]);
		expect(validate).toHaveBeenLastCalledWith({
			props: expect.objectContaining({
				local: "next local",
				sameOrigin: "next same-origin",
				restricted: "next restricted",
			}),
		});
	});

	it("removes inherited-name custom props from both host snapshots", async () => {
		const definitions = {
			toString: prop.string().optional(),
			constructor: prop.string().optional(),
			hasOwnProperty: prop.string().optional(),
		};
		const { instance, host, hostProps } = await renderWith(definitions, {
			toString: undefined,
			constructor: undefined,
			hasOwnProperty: undefined,
		});
		const close = host.close;
		await instance.updateProps({
			toString: "first",
			constructor: "second",
			hasOwnProperty: "third",
		});
		expect(hostProps.toString).toBe("first");
		await instance.updateProps({
			toString: undefined,
			constructor: undefined,
			hasOwnProperty: undefined,
		});
		for (const key of ["toString", "constructor", "hasOwnProperty"]) {
			expect(Object.hasOwn(hostProps, key)).toBe(false);
		}
		expect(host.close).toBe(close);
	});

	it("should reject queued and subsequent prop updates when the instance closes", async () => {
		const harness = createIframeIntegrationHarness();
		const validate = vi.fn();
		const Component = create({
			tag: "integration-close-during-props-sync",
			url: "https://host.example.com/widget",
			props: SYNC_PROP_DEFINITIONS,
			validate,
		});
		const instance = Component({ title: "initial" });
		const { container } = await harness.renderHost(
			instance,
			SYNC_PROP_DEFINITIONS,
		);
		validate.mockClear();

		// Hold the first update at the window boundary so the next update queues.
		vi.spyOn(harness.hostWindow, "postMessage").mockImplementationOnce(
			() => {},
		);
		const first = instance.updateProps({ title: "in flight" });
		const firstRejected = expect(first).rejects.toThrow(
			forgeFrameError("CLOSED", "Messenger destroyed"),
		);
		const queued = instance.updateProps({ title: "queued" });
		const queuedRejected = expect(queued).rejects.toThrow(
			forgeFrameError("CLOSED"),
		);

		await instance.close();
		await firstRejected;
		await queuedRejected;
		await expect(
			instance.updateProps({ title: "after close" }),
		).rejects.toThrow(forgeFrameError("CLOSED"));
		expect(validate).toHaveBeenCalledTimes(1);
		expect(validate).toHaveBeenCalledWith({
			props: expect.objectContaining({ title: "in flight" }),
		});
		expect(container.querySelectorAll("iframe")).toHaveLength(0);
	});

	it("drops a delivered value whose host definition entry is undefined, like an undeclared one", async () => {
		const harness = createIframeIntegrationHarness();
		const consumerDefinitions = { beta: prop.string(), title: prop.string() };
		const hostDefinitions: PropsDefinition<{ beta: string; title: string }> = {
			// @ts-expect-error the annotation stands in for an untyped JavaScript
			// host definition, whose undefined entry the runtime treats as omitted
			beta: undefined,
			title: prop.string(),
		};
		const Component = create({
			tag: "integration-host-undefined-definition",
			url: "https://host.example.com/widget",
			props: consumerDefinitions,
		});
		const instance = Component({ beta: "on", title: "initial" });
		const { hostProps } = await harness.renderHost(instance, hostDefinitions);
		expect(hostProps).toStrictEqual({ title: "initial" });
		await instance.updateProps({ beta: "off", title: "updated" });
		expect(hostProps).toStrictEqual({ title: "updated" });
	});

	it("keeps every field unchecked only for a tag-agnostic host without props", async () => {
		const harness = createIframeIntegrationHarness();
		const Component = create({
			tag: "integration-host-without-definitions",
			url: "https://host.example.com/widget",
			props: { title: prop.string() },
		});
		const { hostProps } = await harness.renderHost(Component({ title: "raw" }));
		expect(hostProps).toEqual({ title: "raw" });
	});

	it("drops every field for the host of a component that declares no props", async () => {
		const harness = createIframeIntegrationHarness();
		const tag = "integration-host-no-props";
		const Declared = create({
			tag,
			url: "https://host.example.com/widget",
			props: { title: prop.string() },
		});
		const container = document.createElement("div");
		document.body.append(container);
		const rendering = Declared({ title: "unexpected" }).render(container);
		// The host page defines the same tag without props, as a consumer with
		// different definitions would see it.
		clearRegisteredComponents();
		const Bare = create({ tag, url: "https://host.example.com/widget" });
		const { hostProps } = await harness.bootstrapIframeHost(container, Bare);
		await rendering;
		expect(hostProps).toStrictEqual({});
	});

	it("prevents stale cancellation handles from removing a new subscription for the same callback", async () => {
		const definitions = { title: prop.string() };
		const { instance, host } = await renderWith(definitions, {
			title: "initial",
		});
		const calls: string[] = [];
		const callback = ({ title }: { title: string }) => {
			calls.push(title);
		};
		const previous = host.onProps(callback);
		const duplicate = host.onProps(callback);
		previous();
		const current = host.onProps(callback);
		previous();
		duplicate();
		await instance.updateProps({ title: "updated" });
		expect(calls).toEqual(["updated"]);
		current();
		await instance.updateProps({ title: "cancelled" });
		expect(calls).toEqual(["updated"]);
	});

	it("should preserve omitted nested optional fields across bootstrap", async () => {
		const definitions = {
			details: prop.object({
				note: prop.string().optional(),
			}),
		};
		const { hostProps } = await renderWith(definitions, { details: {} });
		expect(hostProps.details).toEqual({});
	});
});

describe("undefined in factory input and updates", () => {
	const definitions = {
		title: prop.string(),
		theme: prop.string().default("light"),
		note: prop.string().optional(),
		empty: prop.string().nullable().optional(),
	};

	/** Also records the committed consumer props and the host's notifications. */
	async function renderRecorded(input: InferPropsInput<typeof definitions>) {
		const { instance, host, hostProps } = await renderWith(definitions, input);
		const committed: Record<string, unknown>[] = [];
		instance.event.on("props", (props) => {
			committed.push({ ...props });
		});
		const notifications: Record<string, unknown>[] = [];
		host.onProps((props) => notifications.push({ ...props }));
		return { instance, hostProps, committed, notifications };
	}

	it("resets a prop to its schema default", async () => {
		const { instance, hostProps, committed, notifications } =
			await renderRecorded({
				title: "t",
				theme: "dark",
			});
		expect(hostProps.theme).toBe("dark");
		await instance.updateProps({ theme: undefined });
		expect(hostProps.theme).toBe("light");
		expect(notifications.at(-1)?.theme).toBe("light");
		expect(committed.at(-1)?.theme).toBe("light");
	});

	it("keeps a key left out, including after a reset, and sets a reset prop again", async () => {
		const { instance, hostProps, committed } = await renderRecorded({
			title: "t",
			theme: "dark",
			note: "kept",
		});
		await instance.updateProps({ title: "u" });
		expect(hostProps.theme).toBe("dark");
		expect(hostProps.note).toBe("kept");
		await instance.updateProps({ note: undefined });
		expect(Object.hasOwn(hostProps, "note")).toBe(false);
		// The consumer snapshot keeps every declared key, now without a value.
		expect(committed.at(-1)).toHaveProperty("note", undefined);
		await instance.updateProps({ title: "v" });
		expect(Object.hasOwn(hostProps, "note")).toBe(false);
		await instance.updateProps({ note: "again" });
		expect(hostProps.note).toBe("again");
	});

	it("rejects undefined for a required prop and leaves both snapshots unchanged", async () => {
		const { instance, hostProps, committed, notifications } =
			await renderRecorded({
				title: "t",
			});
		// @ts-expect-error a required prop rejects undefined; this checks the
		// runtime guard JavaScript callers reach
		await expect(instance.updateProps({ title: undefined })).rejects.toThrow(
			forgeFrameError("VALIDATION", "Validation failed: title: Required"),
		);
		expect(hostProps.title).toBe("t");
		expect(notifications).toEqual([]);
		expect(committed).toEqual([]);
		await instance.updateProps({ title: "next" });
		expect(hostProps.title).toBe("next");
	});

	it("delivers null as a value", async () => {
		const { instance, hostProps, notifications } = await renderRecorded({
			title: "t",
			empty: "x",
		});
		await instance.updateProps({ empty: null });
		expect(Object.hasOwn(hostProps, "empty")).toBe(true);
		expect(hostProps.empty).toBeNull();
		expect(notifications.at(-1)).toHaveProperty("empty", null);
	});
});
