/**
 * Integration tests for props the component does not declare: the page that
 * passes one gets an error, while a host drops one it does not know.
 */
import { describe, expect, it } from "vitest";
import { create, prop } from "@/index";
import { forgeFrameError } from "../forgeframe-error";
import { createIframeIntegrationHarness } from "./helpers";

const url = "https://host.example.com/widget";
const undeclared = (name: string) =>
	forgeFrameError(
		"VALIDATION",
		`Prop "${name}" is not declared by the component`,
	);

const createWidget = (tag: string) =>
	create({
		tag,
		url,
		props: { title: prop.string(), "aria-label": prop.string().optional() },
	});

describe("undeclared props", () => {
	it("rejects render() and names the prop, before a frame exists", async () => {
		createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const input = { title: "a", titel: "b" };
		const instance = createWidget("undeclared-render")(input);
		await expect(instance.render(container)).rejects.toThrow(
			undeclared("titel"),
		);
		expect(container.childElementCount).toBe(0);
	});

	it.each(["toString", "constructor", "hasOwnProperty"])(
		"rejects the inherited object name %s",
		async (name) => {
			const instance = createWidget(`undeclared-${name.toLowerCase()}`)({
				title: "a",
				[name]: 1,
			} as { title: string });
			await expect(instance.render("body")).rejects.toThrow(undeclared(name));
		},
	);

	it.each([
		["onRendered", "rendered"],
		["onDisplay", "rendered"],
		["onRender", "render"],
		["onPrerender", "prerender"],
		["onPrerendered", "prerendered"],
		["onClose", "close"],
		["onDestroy", "closed"],
		["onError", "error"],
		["onProps", "props"],
		["onResize", "resize"],
		["onFocus", "focus"],
	])("names the event that replaced the 0.x prop %s", async (name, event) => {
		const instance = createWidget(`undeclared-${name.toLowerCase()}`)({
			title: "a",
			[name]: () => undefined,
		} as { title: string });
		// The name must be one that an instance really emits.
		instance.event.on(event as "render", () => undefined);
		await expect(instance.render("body")).rejects.toThrow(
			forgeFrameError(
				"VALIDATION",
				`Prop "${name}" is not declared by the component. ForgeFrame no longer calls it: use instance.event.on("${event}", handler). Declare it only if the host calls it.`,
			),
		);
	});

	it.each([
		["cspNonce", "cspNonce"],
		["timeout", "initTimeout"],
		["dimensions", "dimensions"],
	])(
		"names the create() option that replaced the 0.x prop %s",
		async (name, option) => {
			const instance = createWidget(`undeclared-${name.toLowerCase()}`)({
				title: "a",
				[name]: "value",
			} as { title: string });
			await expect(instance.render("body")).rejects.toThrow(
				forgeFrameError(
					"VALIDATION",
					`Prop "${name}" is not declared by the component. ForgeFrame reads it from the ${option} option of create(). Declare it only if the host needs it.`,
				),
			);
		},
	);

	it("recovers when an update removes the prop", async () => {
		const harness = createIframeIntegrationHarness();
		const Widget = createWidget("undeclared-recovery");
		const input = { title: "a", titel: "b" };
		const instance = Widget(input);
		await expect(instance.updateProps({ title: "c" })).rejects.toThrow(
			undeclared("titel"),
		);
		await instance.updateProps({ titel: undefined } as object);
		const { hostProps } = await harness.renderHost(instance, {
			title: prop.string(),
		});
		expect(hostProps).toEqual({ title: "a" });
	});

	it("rejects updateProps() and keeps the previous props", async () => {
		const harness = createIframeIntegrationHarness();
		const instance = createWidget("undeclared-update")({ title: "a" });
		const { hostProps } = await harness.renderHost(instance, {
			title: prop.string(),
		});
		const update = { title: "b", extra: 1 };
		await expect(
			instance.updateProps(update as { title: string }),
		).rejects.toThrow(undeclared("extra"));
		expect(hostProps).toEqual({ title: "a" });
		await instance.updateProps({ title: "c", extra: undefined } as object);
		expect(hostProps).toEqual({ title: "c" });
	});

	it("lets a host drop a prop that only a newer consumer declares", async () => {
		const harness = createIframeIntegrationHarness();
		const instance = createWidget("undeclared-newer-consumer")({
			title: "a",
			"aria-label": "newer",
		});
		const { hostProps } = await harness.renderHost(instance, {
			title: prop.string(),
		});
		expect(hostProps).toEqual({ title: "a" });
	});
});
