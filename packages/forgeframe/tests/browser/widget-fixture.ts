import {
	createServer,
	type IncomingMessage,
	type ServerResponse,
} from "node:http";
import { expect, type Frame, type Page } from "@playwright/test";
import type { ComponentInstance } from "@/types";
import { buildLibrary } from "./library-build";
import { listen } from "./servers";

/**
 * A widget with a text, a field and a Save button, and the page around it, for
 * suites that check what a visitor notices.
 */

type Respond = (req: IncomingMessage, res: ServerResponse) => void;

/**
 * What the host page runs. With `?echo` it also passes each label it shows to
 * `onSave`, for a test that cannot look into the widget.
 */
export const HOST_SCRIPT = `
	import {initHost, prop} from "/library.js";
	window.updates = [];
	const host = initHost({
		props: {label: prop.string(), onSave: prop.function({args:[prop.string()]})},
		consumerOrigins: "*",
		autoResize: new URLSearchParams(location.search).has("autoResize"),
	});
	host.onProps((props) => {
		window.updates.push(props.label);
		document.querySelector("#label").textContent = props.label;
	});
	const props = await host.ready;
	document.querySelector("#label").textContent = props.label;
	if (new URLSearchParams(location.search).has("echo")) {
		props.onSave("shown " + props.label);
		host.onProps((latest) => latest.onSave("shown " + latest.label));
	}
	document.querySelector("#save").addEventListener("click", () =>
		props.onSave(document.querySelector("#field").value));
	`;

/** The host page; `script` replaces its inline module. */
export const hostPage = (
	script = `<script type="module">${HOST_SCRIPT}</script>`,
) =>
	`<!doctype html><meta name="viewport" content="width=device-width">
	<p id="label"></p><input id="field"><button id="save">Save</button>
	<div id="content"></div>${script}`;

/** What the consumer page keeps for the test. */
export interface WidgetPage {
	instance: ComponentInstance;
	/** Makes another instance of the same component. */
	createInstance(): ComponentInstance;
	/** Lifecycle events of every instance, in order. */
	events: string[];
	/** Values the widget passed to `onSave`. */
	saved: string[];
	/** Live instances of the component. */
	countInstances(): number;
}

declare const window: Window & typeof globalThis & { widget: WidgetPage };

/** A Playwright page, or a tab from `chromium-process.ts`. */
export interface Evaluates {
	evaluate<Result>(run: () => Result | Promise<Result>): Promise<Result>;
	evaluate<Arg, Result>(
		run: (arg: Arg) => Result | Promise<Result>,
		arg: Arg,
	): Promise<Result>;
}

export interface WidgetOptions {
	path?: string;
	hostOrigins?: string[];
	context?: "iframe" | "popup";
	initTimeout?: number;
	loading?: "eager" | "lazy";
	dimensions?: { width: number | string; height: number | string };
	/** The iframe's `allow` attribute. */
	allow?: string;
}

/**
 * Starts a consumer and a host on separate sites.
 *
 * @param consumerHtml - The page around the widget; it needs a `#mount`
 * @param hostRoutes - Host paths that answer in their own way
 */
export async function startWidgetServers(
	consumerHtml: string,
	hostRoutes: Record<string, Respond> = {},
): Promise<{ consumerOrigin: string; hostOrigin: string }> {
	const library = await buildLibrary();
	const serve = (html: string, routes: Record<string, Respond> = {}) =>
		listen(
			createServer((req, res) => {
				const path = (req.url ?? "/").split("?")[0] ?? "/";
				const script = library.get(path);
				res.setHeader("Content-Type", script ? "text/javascript" : "text/html");
				const respond = routes[path];
				if (respond) respond(req, res);
				else res.end(script ?? html);
			}),
		);
	const consumerOrigin = await serve(consumerHtml);
	const hostOrigin = await serve(hostPage(), hostRoutes);
	return {
		consumerOrigin,
		hostOrigin: hostOrigin.replace("127.0.0.1", "localhost"),
	};
}

/** Defines the widget on the page and keeps an instance, without rendering. */
export async function defineWidget(
	page: Evaluates,
	hostOrigin: string,
	options: WidgetOptions = {},
): Promise<void> {
	await page.evaluate(
		async ({
			hostOrigin,
			options,
		}: {
			hostOrigin: string;
			options: WidgetOptions;
		}) => {
			const libraryUrl = "/library.js";
			const { create, prop } = await import(libraryUrl);
			const Widget = create({
				tag: "browser-widget",
				url: `${hostOrigin}${options.path ?? "/"}`,
				...(options.hostOrigins && { hostOrigins: options.hostOrigins }),
				context: options.context ?? "iframe",
				initTimeout: options.initTimeout ?? 10_000,
				dimensions: options.dimensions ?? { width: 320, height: 160 },
				attributes: {
					loading: options.loading ?? "eager",
					...(options.allow && { allow: options.allow }),
				},
				props: {
					label: prop.string(),
					onSave: prop.function({ args: [prop.string()] }),
				},
			});
			const events: string[] = [];
			const saved: string[] = [];
			const createInstance = () => {
				const instance = Widget({
					label: "first",
					onSave: (value: string) => {
						saved.push(value);
					},
				});
				for (const name of ["render", "rendered", "error", "close", "closed"])
					instance.event.on(name, () => events.push(name));
				return instance;
			};
			window.widget = {
				instance: createInstance(),
				createInstance,
				events,
				saved,
				countInstances: () => Widget.instances.length,
			};
		},
		{ hostOrigin, options },
	);
}

/** Renders the kept instance and returns `rendered` or the error's code. */
export const renderWidget = (page: Evaluates): Promise<string> =>
	page.evaluate(() =>
		window.widget.instance.render("#mount").then(
			() => "rendered",
			(error: { code: string }) => error.code,
		),
	);

/**
 * The widget's document at `url`, in its iframe or its popup, once it exists.
 * `frames()` is a snapshot that can miss a frame that is still attaching. Use it
 * for `evaluate`; for DOM assertions, use `locator(...).contentFrame()`.
 */
export async function widgetDocument(page: Page, url: string): Promise<Frame> {
	const find = () =>
		page
			.context()
			.pages()
			.flatMap((other) => other.frames())
			.find((frame) => frame.url().startsWith(url));
	await expect
		.poll(() => find() !== undefined, { message: `a widget at ${url}` })
		.toBe(true);
	const widget = find();
	if (!widget) throw new Error(`The widget at ${url} went away`);
	return widget;
}

/** Checks what a visitor does: see the widget, read it, fill it in, save. */
export async function expectUsable(
	page: Page,
	hostOrigin: string,
	label: string,
): Promise<void> {
	const widget = await widgetDocument(page, hostOrigin);
	await expect(widget.locator("#label")).toHaveText(label);
	const value = `typed for ${label}`;
	await widget.locator("#field").fill(value);
	await widget.locator("#save").click();
	await expect
		.poll(() => page.evaluate(() => window.widget.saved.at(-1)))
		.toBe(value);
	if (widget.parentFrame()) {
		await expect(page.locator("#mount iframe")).toBeInViewport();
		await expect(page.locator("#mount iframe")).toHaveCSS("opacity", "1");
	}
}

/** Checks that no iframe, popup, loader or instance is left. */
export async function expectNothingLeft(page: Page): Promise<void> {
	await expect(page.locator("iframe")).toHaveCount(0);
	await expect(page.locator("#mount > *")).toHaveCount(0);
	await expect.poll(() => page.context().pages().length).toBe(1);
	expect(await page.evaluate(() => window.widget.countInstances())).toBe(0);
}
