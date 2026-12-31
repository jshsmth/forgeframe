/**
 * Integration tests for v2's secure defaults.
 *
 * Exercises the host consumer allowlist, function URLs that need a host-origin
 * allowlist, and the iframe sandbox option through the public package API and
 * the two-window jsdom harness.
 */
import { describe, expect, it, vi } from "vitest";
import { create, prop } from "@/index";
import { forgeFrameError } from "../forgeframe-error";
import {
	createIframeIntegrationHarness,
	createPopupIntegrationHarness,
} from "./helpers";

const HOST_URL = "https://host.example.com/widget";

describe("Secure defaults integration", () => {
	function mountContainer(): HTMLDivElement {
		const container = document.createElement("div");
		document.body.append(container);
		return container;
	}

	describe("function URLs", () => {
		it.each([
			["a matching origin", "https://host.example.com"],
			["'*'", "*"],
		])(
			"renders and delivers props and callbacks when %s admits the resolved URL",
			async (_label, domain) => {
				const harness = createIframeIntegrationHarness();
				const onReady = vi.fn();
				const definitions = {
					path: prop.string(),
					onReady: prop.function({ args: [prop.string()] }),
				};
				const Component = create({
					tag: `secure-function-url-${domain === "*" ? "any" : "listed"}`,
					url: (props) => `https://host.example.com/${props.path}`,
					hostOrigins: domain,
					props: definitions,
				});
				const { hostProps } = await harness.renderHost(
					Component({ path: "widget", onReady }),
					definitions,
				);
				await harness.withHostGlobalsAsync(() => hostProps.onReady("ready"));

				expect(hostProps.path).toBe("widget");
				expect(onReady).toHaveBeenCalledWith("ready");
			},
		);

		it("rejects render before any popup opens when the resolved origin is not listed", async () => {
			const harness = createPopupIntegrationHarness();
			const Component = create({
				tag: "secure-function-url-unlisted-popup",
				url: () => "https://attacker.example.com/widget",
				hostOrigins: "https://host.example.com",
			});

			await expect(
				Component().render(mountContainer(), "popup"),
			).rejects.toThrow(
				forgeFrameError(
					"ORIGIN_REJECTED",
					'Component URL origin "https://attacker.example.com" is not allowed',
				),
			);
			expect(harness.getLastPopupOpen()).toBeNull();
		});
	});

	describe("sandbox", () => {
		it.each([
			[
				"the default tokens when sandbox is omitted",
				undefined,
				"allow-scripts allow-same-origin allow-forms allow-popups",
			],
			[
				"a custom string verbatim",
				"allow-scripts allow-same-origin allow-modals",
				"allow-scripts allow-same-origin allow-modals",
			],
			["no attribute for false", false, null],
		] as const)(
			"writes %s and completes the handshake",
			async (_label, sandbox, expected) => {
				const harness = createIframeIntegrationHarness();
				const Component = create({
					tag: `secure-sandbox-${String(sandbox).length}`,
					url: HOST_URL,
					...(sandbox === undefined ? {} : { sandbox }),
				});
				const { iframe } = await harness.renderHost(Component());

				expect(iframe.getAttribute("sandbox")).toBe(expected);
			},
		);

		it("rejects a computed sandbox attribute before any iframe is created", async () => {
			createIframeIntegrationHarness();
			const Component = create({
				tag: "secure-computed-sandbox-attribute",
				url: HOST_URL,
				attributes: () =>
					({ SANDBOX: "allow-scripts" }) as Record<string, string>,
			});
			const container = mountContainer();

			await expect(Component().render(container)).rejects.toThrow(
				forgeFrameError(
					"VALIDATION",
					`Iframe attribute "SANDBOX" is not allowed; set the component's sandbox option instead`,
				),
			);
			expect(container.querySelector("iframe")).toBeNull();
		});

		it("ignores sandbox in popup context", async () => {
			const harness = createPopupIntegrationHarness();
			const Component = create({
				tag: "secure-popup-sandbox",
				url: HOST_URL,
				sandbox: "allow-scripts allow-same-origin",
			});
			const rendering = Component().render(mountContainer(), "popup");

			await harness.bootstrapPopupHost();
			await expect(rendering).resolves.toBeUndefined();
			expect(harness.getLastPopupNavigation()).toBe(HOST_URL);
		});
	});
});
