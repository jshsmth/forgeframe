/**
 * Integration tests for the origin-named options and ForgeFrameError codes.
 *
 * Exercises the renamed options end to end, the migration errors for removed
 * names, and the codes ForgeFrame raises on each side of the handshake,
 * including codes that cross windows.
 */
import { describe, expect, it, vi } from "vitest";
import { create, ForgeFrameError, initHost, prop } from "@/index";
import { forgeFrameError } from "../forgeframe-error";
import { createIframeIntegrationHarness } from "./helpers";

const HOST_URL = "https://host.example.com/widget";

function createContainer(): HTMLDivElement {
	const container = document.createElement("div");
	document.body.append(container);
	return container;
}

describe("Origin naming and error codes", () => {
	it("completes a handshake with hostOrigins, initTimeout, context and consumerOrigins", async () => {
		const harness = createIframeIntegrationHarness();
		const Component = create({
			tag: "renamed-options-handshake",
			url: (props) => `${HOST_URL}?id=${props.id}`,
			hostOrigins: "https://host.example.com",
			initTimeout: 2000,
			context: "iframe",
			props: { id: prop.string() },
		});
		const { host, hostProps } = await harness.renderHost(
			Component({ id: "a" }),
			Component,
			{ consumerOrigins: [harness.consumerOrigin] },
		);
		expect(host.consumerOrigin).toBe(harness.consumerOrigin);
		// Read-only at runtime too, not only in the types.
		expect(() => {
			// @ts-expect-error consumerOrigin is read-only
			host.consumerOrigin = "https://x.test";
		}).toThrow(TypeError);
		expect(host.consumerOrigin).toBe(harness.consumerOrigin);
		expect(hostProps.id).toBe("a");
	});

	it.each([
		["domain", "https://host.example.com", "hostOrigins"],
		["defaultContext", "popup", "context"],
	])(
		"rejects the removed %s option, naming %s",
		(option, value, replacement) => {
			expect(() =>
				create({
					tag: `removed-option-${option.toLowerCase()}`,
					url: HOST_URL,
					...{ [option]: value },
				}),
			).toThrow(
				forgeFrameError(
					"VALIDATION",
					`"${option}" was renamed. Use ${replacement}`,
				),
			);
		},
	);

	it("rejects initHost's removed allowedConsumerDomains option, naming consumerOrigins", () => {
		expect(() =>
			initHost({
				...{ allowedConsumerDomains: "*" },
				props: "unchecked",
				consumerOrigins: "*",
			}),
		).toThrow(forgeFrameError("VALIDATION", "renamed to consumerOrigins"));
	});

	it.each([
		["hostOrigins", "app.example.com"],
		["peers", "true"],
	])("rejects a %s string without a scheme", (option, value) => {
		expect(() =>
			create({
				tag: `bare-host-${option.toLowerCase()}`,
				url: HOST_URL,
				...{ [option]: value },
			}),
		).toThrow(
			forgeFrameError("VALIDATION", `"${value}", which is not an origin`),
		);
	});

	it("wraps a component validate failure as VALIDATION with the original as cause", async () => {
		createIframeIntegrationHarness();
		const reason = new RangeError("Amount must be positive");
		const Component = create({
			tag: "validate-cause",
			url: HOST_URL,
			props: { amount: prop.number() },
			validate: () => {
				throw reason;
			},
		});
		const container = createContainer();
		const error = await Component({ amount: -1 })
			.render(container)
			.catch((caught: unknown) => caught);
		expect(error).toEqual(
			forgeFrameError("VALIDATION", "Amount must be positive"),
		);
		expect((error as Error).cause).toBe(reason);
		expect(container.querySelector("iframe")).toBeNull();
	});

	it("passes errors thrown by URL functions and templates through unchanged", async () => {
		createIframeIntegrationHarness();
		class TenantError extends Error {}
		const urlError = new TenantError("no tenant");
		const UrlComponent = create({
			tag: "user-url-error",
			url: () => {
				throw urlError;
			},
			hostOrigins: "*",
		});
		await expect(UrlComponent().render(createContainer())).rejects.toBe(
			urlError,
		);
	});

	it("rejects render with CANCELLED when close() interrupts it", async () => {
		createIframeIntegrationHarness();
		const Component = create({ tag: "cancelled-render", url: HOST_URL });
		const instance = Component();
		const rendering = instance.render(createContainer());
		await instance.close();
		const error = await rendering.catch((caught: unknown) => caught);
		expect(error).toEqual(forgeFrameError("CANCELLED"));
		expect(
			await instance.updateProps({}).catch((caught: unknown) => caught),
		).toEqual(forgeFrameError("CLOSED"));
		expect(
			await instance
				.render(createContainer())
				.catch((caught: unknown) => caught),
		).toEqual(forgeFrameError("CLOSED"));
	});

	it("rejects render with CLOSED when the host closes during the handshake", async () => {
		const harness = createIframeIntegrationHarness();
		const Component = create({ tag: "host-closed-render", url: HOST_URL });
		const container = createContainer();
		const rendering = Component().render(container);
		void rendering.catch(() => {});
		harness.attachHostToIframe(await harness.waitForIframe(container));
		const host = harness.bootstrapHost(Component, { autoInit: false });
		if (!host) throw new Error("Expected a host");
		await harness.withHostGlobalsAsync(() => host.ready);
		await harness.withHostGlobalsAsync(() => host.close()).catch(() => {});

		expect(await rendering.catch((caught: unknown) => caught)).toEqual(
			forgeFrameError("CLOSED", "closed by its host or the user"),
		);
	});

	it("rejects host.ready and emits error with the same VALIDATION when a host schema throws instead of returning issues", async () => {
		const harness = createIframeIntegrationHarness();
		const Component = create({
			tag: "host-throwing-schema",
			url: HOST_URL,
			props: { amount: prop.number() },
			initTimeout: 300,
		});
		const container = createContainer();
		vi.spyOn(console, "error").mockImplementation(() => {});
		const rendering = Component({ amount: 5 }).render(container);
		void rendering.catch(() => {});
		harness.attachHostToIframe(await harness.waitForIframe(container));
		const thrown = new Error("schema exploded");
		const host = harness.bootstrapHost({
			amount: {
				"~standard": {
					version: 1,
					vendor: "test",
					validate: () => {
						throw thrown;
					},
				},
			},
		});
		if (!host) throw new Error("Expected a host");
		const emitted: Error[] = [];
		host.on("error", (err) => {
			emitted.push(err);
		});

		const error = await host.ready.catch((caught: unknown) => caught);
		expect(error).toEqual(forgeFrameError("VALIDATION", "schema exploded"));
		expect((error as Error).cause).toBe(thrown);
		expect(emitted).toEqual([error]);
		expect(emitted[0]).toBe(error);
		await rendering.catch(() => {});
	});

	it("reports a host schema rejection as INIT_TIMEOUT whose cause carries the host's VALIDATION", async () => {
		const harness = createIframeIntegrationHarness();
		const Component = create({
			tag: "host-rejection-code",
			url: HOST_URL,
			props: { amount: prop.number() },
			initTimeout: 300,
		});
		const container = createContainer();
		const instance = Component({ amount: 5 });
		const consumerErrors: unknown[] = [];
		instance.event.on("error", (error) => {
			consumerErrors.push(error);
		});
		vi.spyOn(console, "error").mockImplementation(() => {});
		const rendering = instance.render(container);
		void rendering.catch(() => {});
		harness.attachHostToIframe(await harness.waitForIframe(container));

		const host = harness.bootstrapHost({ amount: prop.string() });
		if (!host) throw new Error("Expected a host");
		const hostErrors: unknown[] = [];
		host.on("error", (error) => {
			hostErrors.push(error);
		});
		expect(await host.ready.catch((caught: unknown) => caught)).toEqual(
			forgeFrameError("VALIDATION"),
		);

		const error = await rendering.catch((caught: unknown) => caught);
		expect(error).toEqual(
			forgeFrameError("INIT_TIMEOUT", "Expected string, got number"),
		);
		expect((error as Error).cause).toEqual(forgeFrameError("VALIDATION"));
		expect(consumerErrors).toEqual([error]);
		expect(hostErrors).toEqual([forgeFrameError("VALIDATION")]);
	});

	it("rejects a throwing remote callback with a plain Error that carries no code", async () => {
		const harness = createIframeIntegrationHarness();
		const Component = create({
			tag: "callback-error-code",
			url: HOST_URL,
			props: {
				onPlain: prop.function({ args: [] }),
				onCoded: prop.function({ args: [] }),
			},
		});
		const { hostProps } = await harness.renderHost(
			Component({
				onPlain: () => {
					throw new Error("plain failure");
				},
				onCoded: () => {
					throw new ForgeFrameError("CAPACITY", "coded failure");
				},
			}),
			Component,
		);

		for (const [call, message] of [
			[hostProps.onPlain, "plain failure"],
			[hostProps.onCoded, "coded failure"],
		] as const) {
			const error = await harness.withHostGlobalsAsync(() =>
				call().catch((caught: unknown) => caught),
			);
			expect(error).toBeInstanceOf(Error);
			expect(error).not.toBeInstanceOf(ForgeFrameError);
			expect((error as Error).message).toBe(message);
			expect(error).not.toHaveProperty("code");
		}
	});

	it("rejects a URL outside hostOrigins with ORIGIN_REJECTED and keeps the instance open for a retry", async () => {
		const harness = createIframeIntegrationHarness();
		const Component = create({
			tag: "url-origin-retry",
			url: (props) => `https://${props.tenant}.example.com/widget`,
			hostOrigins: "https://host.example.com",
			props: { tenant: prop.string() },
		});
		const container = createContainer();
		const instance = Component({ tenant: "attacker" });

		expect(
			await instance.render(container).catch((caught: unknown) => caught),
		).toEqual(
			forgeFrameError("ORIGIN_REJECTED", "https://attacker.example.com"),
		);
		expect(container.querySelector("iframe")).toBeNull();
		expect(Component.instances).toEqual([instance]);

		await instance.updateProps({ tenant: "host" });
		const rendering = instance.render(container);
		const { hostProps } = await harness.bootstrapIframeHost(
			container,
			Component,
		);
		await expect(rendering).resolves.toBeUndefined();
		expect(hostProps.tenant).toBe("host");
	});

	it("applies show, hide, focus and resize before they return", async () => {
		const harness = createIframeIntegrationHarness();
		const Component = create({ tag: "sync-dom-methods", url: HOST_URL });
		const instance = Component();
		const { iframe } = await harness.renderHost(instance, Component);
		const events: string[] = [];
		instance.event.on("focus", () => {
			events.push("focus");
		});
		instance.event.on("resize", (size) => {
			events.push(`resize:${size.width}`);
		});

		expect(instance.hide()).toBeUndefined();
		expect(iframe.style.display).toBe("none");
		expect(instance.show()).toBeUndefined();
		expect(iframe.style.display).not.toBe("none");
		expect(instance.resize({ width: 321 })).toBeUndefined();
		expect(iframe.style.width).toBe("321px");
		expect(instance.focus()).toBeUndefined();
		expect(events).toEqual(["resize:321", "focus"]);
	});
});
