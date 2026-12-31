/**
 * @vitest-environment node
 */

import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Matches a ForgeFrameError by name and code. vi.resetModules() gives each
 * test its own ForgeFrameError class, so the shared instanceof matcher cannot
 * apply in this file.
 */
function codedError(code: string, message: string) {
	return expect.objectContaining({
		name: "ForgeFrameError",
		code,
		message: expect.stringContaining(message),
	});
}

afterEach(() => {
	vi.resetModules();
});

describe("Index node smoke", () => {
	it("should import the public entrypoint and expose the stable root API without browser globals", async () => {
		expect("window" in globalThis).toBe(false);

		const publicEntrypoint = await import("@/index");
		const { ForgeFrameError, VERSION, create, initHost, isHost, prop } =
			publicEntrypoint;

		expect(Object.keys(publicEntrypoint).sort()).toEqual([
			"ForgeFrameError",
			"VERSION",
			"closeAll",
			"create",
			"initHost",
			"isHost",
			"prop",
		]);
		expect(new ForgeFrameError("CLOSED", "gone")).toMatchObject({
			name: "ForgeFrameError",
			code: "CLOSED",
		});
		expect(typeof VERSION).toBe("string");
		expect(typeof prop.string).toBe("function");
		expect(isHost()).toBe(false);

		const AbsoluteUrlComponent = create({
			tag: "node-absolute-component",
			url: "https://example.com/host.html",
		});
		create({
			tag: "node-relative-component",
			url: "/host.html",
		});

		expect(
			initHost(AbsoluteUrlComponent, {
				consumerOrigins: "https://consumer.example.com",
			}),
		).toBeNull();
		expect(initHost({ props: "unchecked", consumerOrigins: "*" })).toBeNull();
		expect(
			initHost({
				props: {},
				consumerOrigins: "*",
				autoResize: { height: true, element: "#card" },
			}),
		).toBeNull();
		// Argument checks run before the environment check.
		expect(() => (initHost as () => unknown)()).toThrow(
			codedError("VALIDATION", "initHost(Component, { consumerOrigins })"),
		);
		expect(() =>
			initHost(AbsoluteUrlComponent, {} as { consumerOrigins: string }),
		).toThrow(codedError("VALIDATION", "consumerOrigins"));
	});

	it("should give the classic script the same exports, with prop as a plain object", async () => {
		const script = await import("@/global");
		const { prop, ...others } = await import("@/index");

		expect(script).toMatchObject(others);
		expect(Object.keys(script).sort()).toEqual(
			[...Object.keys(others), "prop"].sort(),
		);
		expect(Object.getPrototypeOf(script.prop)).toBe(Object.prototype);
		expect(script.prop).toEqual({ ...prop });
	});

	it("should offer exactly the documented builders on prop", async () => {
		const { prop } = await import("@/index");

		// Every value export of builders.ts is public, so a helper there would be too.
		expect(Object.keys(prop).sort()).toEqual([
			"any",
			"array",
			"boolean",
			"date",
			"enum",
			"error",
			"function",
			"literal",
			"number",
			"object",
			"promise",
			"record",
			"regexp",
			"string",
			"tuple",
			"union",
		]);
	});

	it("should import the React entry without browser globals and server-render only the container", async () => {
		expect("window" in globalThis).toBe(false);

		const reactEntrypoint = await import("@/react");
		expect(Object.keys(reactEntrypoint)).toEqual(["createReactComponent"]);
		const { create } = await import("@/index");
		const { createElement } = await import("react");
		const { renderToString } = await import("react-dom/server");
		const Component = create({
			tag: "node-react-ssr",
			url: "https://example.com/host.html",
		});
		const Wrapped = reactEntrypoint.createReactComponent(Component);

		const html = renderToString(createElement(Wrapped, { className: "embed" }));

		expect(html).toBe('<div class="embed" style="display:inline-block"></div>');
		expect(Component.instances).toHaveLength(0);
	});

	it("should reject malformed string urls without browser globals", async () => {
		const { create } = await import("@/index");

		expect(() =>
			create({
				tag: "node-invalid-component",
				url: "http://",
			}),
		).toThrow(codedError("VALIDATION", "Invalid component URL"));
	});
});
