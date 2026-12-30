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
		/** Rejections that this window reported as unhandled. */
		unhandled: string[];
		/** Settles the promises that this side sent. */
		settle(): void;
		/** Exports a value from the widget. */
		exportValue(value: unknown): Promise<void>;
	};

let consumerOrigin: string;
let hostOrigin: string;

test.beforeAll(async () => {
	({ consumerOrigin, hostOrigin } = await startWidgetServers(
		`<!doctype html><div id="mount"></div><div id="other"></div>
		<script>
			window.unhandled = [];
			addEventListener("unhandledrejection", (event) => window.unhandled.push(String(event.reason)));
		</script>`,
		{
			"/host": (_req, res) =>
				res.end(`<!doctype html><script type="module">
					import {initHost} from "/library.js";
					window.unhandled = [];
					addEventListener("unhandledrejection", (event) => window.unhandled.push(String(event.reason)));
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

test("a class instance without fields rejects everywhere, and no other object does", async ({
	page,
}) => {
	const host = await render(page);
	/** Classes of this window and of another one. */
	const classes = `(() => {
		const frame = document.body.appendChild(document.createElement("iframe"));
		const code = "({" +
			"Money: class { #amount = 5; get amount() { return this.#amount; } }," +
			"Empty: class {}," +
			"Mixed: class { currency = 'AUD'; #amount = 5; get amount() { return this.#amount; } }," +
			"Encoded: class { #amount = 5; toJSON() { return {amount: this.#amount}; } }," +
			"plain: () => [{}, Object.create(null), new Date(0), Object('')]})";
		return [window, frame.contentWindow].map((realm) => realm.eval(code));
	})()`;
	const sends = [
		[page, "(value) => window.instance.updateProps({value})"],
		[host, "window.exportValue"],
		[host, "window.props.echo"],
		[page, "window.instance.exports.echo"],
	] as const;
	const refusal = expect.stringMatching(
		/^VALIDATION Cannot send a value at (\S+\.)?deep\.0: a class instance without enumerable fields would arrive as {}\. Send a plain object, or give its class a toJSON\(\) method\.$/,
	);
	for (const [side, send] of sends)
		expect(
			await side.evaluate(`(async () => {
				const failures = [];
				for (const {Money, Empty} of ${classes})
					for (const value of [new Money(), new Empty()])
						failures.push(await (${send})({deep: [value]}).then(
							() => "crossed", (error) => error.code + " " + error.message));
				return failures;
			})()`),
		).toEqual([refusal, refusal, refusal, refusal]);
	for (const [side, send, arrived] of [
		[...sends[0], () => host.evaluate("window.props.value")],
		[...sends[1], () => page.evaluate("window.instance.exports.value")],
		[...sends[2], () => page.evaluate("window.received")],
		[...sends[3], () => host.evaluate("window.received")],
	] as const) {
		await side.evaluate(
			`(${send})(${classes}.map(({Mixed, Encoded, plain}) => [new Mixed(), new Encoded(), plain()])).then(() => {})`,
		);
		const expected = [
			{ currency: "AUD" },
			{ amount: 5 },
			[{}, {}, new Date(0), ""],
		];
		expect(await arrived()).toEqual([expected, expected]);
	}
});

/** Makes one promise that resolves and one that rejects, once `settle()` runs. */
const MAKE_PROMISES = `(() => {
	const [good, bad] = [Promise.withResolvers(), Promise.withResolvers()];
	window.settle = () => {
		good.resolve({at: new Date(7), add: (count) => count + 1, later: Promise.resolve("deep")});
		bad.reject(Object.assign(new RangeError("too much"), {code: "E_MAX"}));
	};
	return {good: good.promise, bad: bad.promise};
})()`;
/** Waits for the promises in `value` and describes their outcome. */
const awaitPromises = (value: string) => `(async ({good, bad}) => {
	const {at, add, later} = await good;
	const error = await bad.catch((error) => error);
	return [at.getTime(), await add(1), await later, error instanceof Error, error.message, error.cause];
})(${value})`;
const SETTLED = [
	7,
	2,
	"deep",
	true,
	"too much",
	{ name: "RangeError", code: "E_MAX" },
];

test("promises settle in the other window, everywhere", async ({ page }) => {
	const host = await render(page);
	await page.evaluate(
		`window.instance.updateProps({value: ${MAKE_PROMISES}}).then(() => window.settle())`,
	);
	expect(await host.evaluate(awaitPromises("window.props.value"))).toEqual(
		SETTLED,
	);
	await host.evaluate(
		`window.exportValue(${MAKE_PROMISES}).then(() => window.settle())`,
	);
	expect(
		await page.evaluate(awaitPromises("window.instance.exports.value")),
	).toEqual(SETTLED);
	for (const [caller, owner, echo] of [
		[host, page, "window.props.echo"],
		[page, host, "window.instance.exports.echo"],
	] as const) {
		await caller.evaluate(
			`${echo}(${MAKE_PROMISES}).then((value) => { window.returned = value; window.settle(); })`,
		);
		expect(await owner.evaluate(awaitPromises("window.received"))).toEqual(
			SETTLED,
		);
		expect(await caller.evaluate(awaitPromises("window.returned"))).toEqual(
			SETTLED,
		);
	}
	for (const side of [page, host])
		expect(await side.evaluate(() => window.unhandled)).toEqual([]);
});

test("a rejection that nobody handles is not reported in either window", async ({
	page,
}) => {
	const host = await render(page);
	for (const [caller, echo] of [
		[host, "window.props.echo"],
		[page, "window.instance.exports.echo"],
	] as const)
		await caller.evaluate(
			`${echo}(${MAKE_PROMISES}).then(() => window.settle())`,
		);
	// Longer than any engine waits before it reports one.
	await page.waitForTimeout(200);
	for (const side of [page, host])
		expect(await side.evaluate(() => window.unhandled)).toEqual([]);
});

for (const change of ["reloads", "is moved"])
	test(`open promises when the iframe ${change}: the old ones reject, the new page gets the current ones`, async ({
		page,
	}) => {
		const host = await render(page);
		await page.evaluate(
			`window.instance.updateProps({value: ${MAKE_PROMISES}})`,
		);
		await host.evaluate(`window.exportValue(${MAKE_PROMISES})`);
		await page.evaluate(`
			const {good} = window.instance.exports.value;
			window.old = good.catch((error) => error.code);
			window.instance.exports.echo({good: new Promise(() => {})}).then((value) => {
				window.oldResult = value.good.catch((error) => error.code);
			});
		`);
		await page.waitForFunction("Boolean(window.oldResult)");
		await page.evaluate((change) => {
			const iframe = document.querySelector("iframe");
			if (!iframe) throw new Error("no iframe");
			if (change === "reloads") iframe.src = `${iframe.src}`;
			else document.querySelector("#other")?.append(iframe);
		}, change);
		expect(await page.evaluate("Promise.all([old, oldResult])")).toEqual([
			"CLOSED",
			"CLOSED",
		]);
		await expect
			.poll(async () => {
				const next = await hostFrame(page, hostOrigin);
				return next === host && change !== "reloads"
					? false
					: next.evaluate(() => Boolean(window.props?.value));
			})
			.toBe(true);
		const next = await hostFrame(page, hostOrigin);
		await page.evaluate(() => window.settle());
		expect(await next.evaluate(awaitPromises("window.props.value"))).toEqual(
			SETTLED,
		);
	});
