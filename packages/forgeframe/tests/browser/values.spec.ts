import { expect, type Page, test } from "@playwright/test";
import type { ComponentInstance } from "@/types";
import { hostFrame } from "./host-frame";
import { closeServers } from "./servers";
import { startWidgetServers } from "./widget-fixture";

/**
 * Values that need more than JSON, between a page and a widget on another
 * site: in props, exports, arguments and results.
 */

type Echo = (value: unknown) => Promise<unknown>;

declare const window: Window &
	typeof globalThis & {
		instance: ComponentInstance<
			{ value?: unknown },
			{ value?: unknown },
			{ value?: unknown; echo: Echo }
		>;
		/** What the last echo on this side received. */
		received: unknown;
		/** The widget's props. */
		props: { value?: unknown; echo: Echo };
		/** Exports a value from the widget. */
		exportValue(value: unknown): Promise<void>;
	};

let consumerOrigin: string;
let hostOrigin: string;

test.beforeAll(async () => {
	({ consumerOrigin, hostOrigin } = await startWidgetServers(
		'<!doctype html><div id="mount"></div>',
		{
			"/host": (_req, res) =>
				res.end(`<!doctype html><script type="module">
					import {initHost} from "/library.js";
					const host = initHost({props: "unchecked", consumerOrigins: "*"});
					window.props = await host.ready;
					const echo = (value) => window.received = value;
					window.exportValue = (value) => host.export({value, echo});
					await window.exportValue();
				</script>`),
		},
	));
});

test.afterAll(closeServers);

/** Renders the widget, with an `echo` on both sides, and returns its frame. */
async function render(page: Page) {
	await page.goto(consumerOrigin);
	await page.evaluate(async (url) => {
		const libraryUrl = "/library.js";
		const { create, prop } = await import(libraryUrl);
		window.instance = create({
			tag: "browser-values",
			url,
			props: {
				value: prop.any().optional(),
				echo: prop.function.unchecked(),
			},
			exports: prop.object({
				value: prop.any().optional(),
				echo: prop.function.unchecked(),
			}),
		})({
			echo: (value: unknown) => {
				window.received = value;
				return value;
			},
		});
		await window.instance.render("#mount");
	}, `${hostOrigin}/host`);
	const host = await hostFrame(page, hostOrigin);
	await expect
		.poll(() => page.evaluate(() => Boolean(window.instance.exports)))
		.toBe(true);
	return host;
}

test("errors and regular expressions arrive as what they are, everywhere", async ({
	page,
}) => {
	const host = await render(page);
	/** Makes the values, also from another window, and what to expect of them. */
	const make = `() => {
		const frame = document.body.appendChild(document.createElement("iframe"));
		const other = frame.contentWindow;
		const aborted = AbortSignal.abort().reason;
		return {
			error: Object.assign(new TypeError("failed"), {code: "E_TYPE", secret: 1}),
			foreign: new other.RangeError("failed"),
			aborted,
			list: [/a\\/b[c-e]/giu, new other.RegExp("^x$", "m"), {deep: new Error("in", {cause: "secret"})}],
		};
	}`;
	const describeValue = `(value) => {
		const error = ({name, message, cause, ...rest}) => ({name, message, cause, rest, own: Object.keys(rest)});
		const isLocal = [value.error, value.foreign, value.aborted, value.list[2].deep].every((entry) => entry instanceof Error)
			&& value.list[0] instanceof RegExp && value.list[1] instanceof RegExp;
		return {
			isLocal,
			error: error(value.error),
			foreign: error(value.foreign),
			aborted: value.aborted.cause,
			deep: error(value.list[2].deep),
			patterns: value.list.slice(0, 2).map(String),
		};
	}`;
	const expected = {
		isLocal: true,
		error: {
			name: "Error",
			message: "failed",
			cause: { name: "TypeError", code: "E_TYPE" },
			rest: {},
			own: [],
		},
		foreign: {
			name: "Error",
			message: "failed",
			cause: { name: "RangeError" },
			rest: {},
			own: [],
		},
		aborted: { name: "AbortError", code: 20 },
		deep: {
			name: "Error",
			message: "in",
			cause: { name: "Error" },
			rest: {},
			own: [],
		},
		patterns: ["/a\\/b[c-e]/giu", "/^x$/m"],
	};
	const inHost = (code: string) => host.evaluate(code);
	const onPage = (code: string) => page.evaluate(code);

	await onPage(`window.instance.updateProps({value: (${make})()})`);
	expect(await inHost(`(${describeValue})(window.props.value)`)).toEqual(
		expected,
	);
	await inHost(`window.exportValue((${make})())`);
	expect(
		await onPage(`(${describeValue})(window.instance.exports.value)`),
	).toEqual(expected);
	expect(
		await inHost(`window.props.echo((${make})()).then(${describeValue})`),
	).toEqual(expected);
	expect(await onPage(`(${describeValue})(window.received)`)).toEqual(expected);
	expect(
		await onPage(
			`window.instance.exports.echo((${make})()).then(${describeValue})`,
		),
	).toEqual(expected);
	expect(await inHost(`(${describeValue})(window.received)`)).toEqual(expected);
});
