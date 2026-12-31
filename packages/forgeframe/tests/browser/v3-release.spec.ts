import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { expect, type Frame, type Page, test } from "@playwright/test";
import type * as Library from "@/index";
import type { ComponentInstance } from "@/types";
import { buildLibrary } from "./library-build";
import { closeServers, listen } from "./servers";
import { widgetDocument } from "./widget-fixture";

/**
 * A page and a widget on different 3.x versions, which every site has while one
 * of the two updates first. `forgeframe-v3` is an npm alias for the published
 * 3.0.0. Both pages forbid `eval()`, as strict sites do.
 */

type Value = Record<string, unknown>;
type Callback = (value: Value) => Promise<Value>;

declare const window: Window &
	typeof globalThis & {
		library: typeof Library;
		instance: ComponentInstance<Value, Value>;
		/** In the widget: each set of props, the first one included. */
		seen: Value[];
		/** In the widget: the page's callback, from the latest props. */
		callPage: Callback;
		/** In the page: the widget's exported method. */
		callWidget(value: Value, callback: Callback): Promise<Value>;
		/** Whether the page could make code from text. */
		evalWorks: boolean;
	};

const VERSIONS = ["3.0.0", "this version"] as const;
type Version = (typeof VERSIONS)[number];

const pathOf = (version: Version) => (version === "3.0.0" ? "/v3" : "/next");

const TRY_EVAL = `
	try { new Function(""); window.evalWorks = true; } catch { window.evalWorks = false; }`;

const consumerPage = (version: string) => `<!doctype html><div id="mount"></div>
	<script type="module" nonce="n">
		import * as library from "${version}/library.js";
		${TRY_EVAL}
		window.library = library;
		window.callWidget = (value, callback) =>
			window.instance.exports.shout(value, callback);
	</script>`;

const hostPage = (version: string) => `<!doctype html><p id="state"></p>
	<script type="module" nonce="n">
		import { initHost } from "${version}/library.js";
		${TRY_EVAL}
		const host = initHost({ props: "unchecked", consumerOrigins: "*" });
		const seen = [];
		host.onProps((props) => seen.push({ ...props }));
		seen.unshift({ ...(await host.ready) });
		await host.export({
			shout: async (value, callback) => {
				const answer = await callback(value);
				if (answer.fail)
					throw Object.assign(new TypeError("the widget failed"), { code: "E_WIDGET" });
				return { value, answer, later: async () => new Date(9) };
			},
		});
		window.seen = seen;
		window.callPage = (value) => seen.at(-1).onCall(value);
		document.querySelector("#state").textContent = "ready";
	</script>`;

let consumerOrigin: string;
let hostOrigin: string;

test.beforeAll(async () => {
	const scripts = new Map<string, string>();
	for (const [path, code] of await buildLibrary())
		scripts.set(`/next${path}`, code);
	const released = fileURLToPath(
		new URL("../../../../node_modules/forgeframe-v3/dist/", import.meta.url),
	);
	for (const name of readdirSync(released))
		if (name.endsWith(".js"))
			scripts.set(
				`/v3/${name === "forgeframe.js" ? "library.js" : name}`,
				readFileSync(`${released}${name}`, "utf8"),
			);
	const serve = (html: (version: string) => string) =>
		listen(
			createServer((req, res) => {
				const path = req.url ?? "/";
				const script = scripts.get(path);
				res.setHeader("Content-Type", script ? "text/javascript" : "text/html");
				res.setHeader(
					"Content-Security-Policy",
					"script-src 'nonce-n' 'strict-dynamic'; object-src 'none'",
				);
				res.end(script ?? html(path));
			}),
		);
	consumerOrigin = await serve(consumerPage);
	hostOrigin = (await serve(hostPage)).replace("127.0.0.1", "localhost");
});

test.afterAll(closeServers);

/** Renders the widget and returns its document once it has exported. */
async function render(
	page: Page,
	context: "iframe" | "popup",
	consumer: Version,
	host: Version,
): Promise<Frame> {
	await page.goto(`${consumerOrigin}${pathOf(consumer)}`);
	await page.waitForFunction(() => window.library !== undefined);
	const url = `${hostOrigin}${pathOf(host)}`;
	await page.evaluate(
		async ({ url, context }) => {
			const { create, prop } = window.library;
			window.instance = create({
				tag: "version-pair",
				url,
				props: {
					rows: prop.array(
						prop.object({
							id: prop.number(),
							name: prop.string(),
							tags: prop.array(prop.string()),
							at: prop.date(),
						}),
					),
					extra: prop.any(),
					onCall: prop.function({ args: [prop.any()], returns: prop.any() }),
				},
			})({
				rows: Array.from({ length: 50 }, (_, id) => ({
					id,
					name: `row ${id} "q" \u2028`,
					tags: ["a", "b"],
					at: new Date(id * 1000 + 1),
				})),
				extra: {
					marked: { __forgeframe_wire_type__: "date", x: 1 },
					error: new RangeError("in a prop"),
					pattern: /a+/gi,
					nothing: null,
					later: Promise.resolve(new Date(3)),
				},
				onCall: async (sent: unknown) => {
					const value = sent as Value;
					if (value.fail)
						throw Object.assign(new SyntaxError("the page failed"), {
							code: "E_PAGE",
						});
					return {
						value,
						at: new Date(4),
						again: async (next: unknown) => [next, new Date(5)],
					};
				},
			}) as unknown as typeof window.instance;
			await window.instance.render("#mount", context);
		},
		{ url, context },
	);
	const widget = await widgetDocument(page, url);
	await expect(widget.locator("#state")).toHaveText("ready");
	return widget;
}

for (const context of ["iframe", "popup"] as const)
	for (const consumer of VERSIONS)
		for (const host of VERSIONS)
			test(`${context}: a page on ${consumer} and a widget on ${host}`, async ({
				page,
			}) => {
				const errors: string[] = [];
				page.on("pageerror", (error) => errors.push(String(error)));
				const widget = await render(page, context, consumer, host);
				expect(await page.evaluate(() => window.evalWorks)).toBe(false);
				expect(await widget.evaluate(() => window.evalWorks)).toBe(false);

				// The first props. A Date shows as its time, so text would not pass.
				expect(
					await widget.evaluate(async () => {
						const { rows, extra } = window.seen[0] as unknown as {
							rows: { id: number; name: string; tags: string[]; at: Date }[];
							extra: Record<string, unknown> & {
								error: Error;
								later: Promise<Date>;
							};
						};
						return {
							count: rows.length,
							last: { ...rows[49], at: rows[49]?.at.getTime() },
							marked: extra.marked,
							error: [extra.error instanceof Error, extra.error.message],
							pattern: String(extra.pattern),
							nothing: extra.nothing,
							later: (await extra.later).getTime(),
						};
					}),
				).toEqual({
					count: 50,
					last: {
						id: 49,
						name: 'row 49 "q" \u2028',
						tags: ["a", "b"],
						at: 49001,
					},
					marked: { __forgeframe_wire_type__: "date", x: 1 },
					error: [true, "in a prop"],
					pattern: "/a+/gi",
					nothing: null,
					later: 3,
				});

				// An update.
				await page.evaluate(() =>
					window.instance.updateProps({
						rows: [{ id: 1, name: "new", tags: [], at: new Date(6) }],
						extra: { when: new Date(7) },
					}),
				);
				const latest = () =>
					widget.evaluate(() => {
						const { rows, extra } = window.seen.at(-1) as unknown as {
							rows: { name: string; at: Date }[];
							extra: { when?: Date };
						};
						return [
							rows.length,
							rows[0]?.name,
							rows[0]?.at.getTime(),
							extra.when?.getTime(),
						];
					});
				await expect.poll(latest).toEqual([1, "new", 6, 7]);

				// Calls both ways, with a Date and a function in arguments and results.
				expect(
					await widget.evaluate(async () => {
						const { value, at, again } = (await window.callPage({
							at: new Date(11),
							list: [1, "2"],
						})) as {
							value: { at: Date; list: unknown[] };
							at: Date;
							again(value: Date): Promise<Date[]>;
						};
						return {
							sent: [value.at.getTime(), value.list],
							at: at.getTime(),
							again: (await again(new Date(12))).map((date) => date.getTime()),
						};
					}),
				).toEqual({ sent: [11, [1, "2"]], at: 4, again: [12, 5] });
				expect(
					await page.evaluate(async () => {
						const { value, answer, later } = (await window.callWidget(
							{ at: new Date(13) },
							async (value) => ({ value, n: 1 }),
						)) as {
							value: { at: Date };
							answer: { value: { at: Date }; n: number };
							later(): Promise<Date>;
						};
						return [
							value.at.getTime(),
							answer.value.at.getTime(),
							answer.n,
							(await later()).getTime(),
						];
					}),
				).toEqual([13, 13, 1, 9]);

				// Errors both ways.
				expect(
					await widget.evaluate(() =>
						window
							.callPage({ fail: true })
							.catch((error: Error) => [
								error instanceof Error,
								error.message,
								error.cause,
							]),
					),
				).toEqual([
					true,
					"the page failed",
					{ name: "SyntaxError", code: "E_PAGE" },
				]);
				expect(
					await page.evaluate(() =>
						window
							.callWidget({}, async () => ({ fail: true }))
							.catch((error: Error) => [
								error instanceof Error,
								error.message,
								error.cause,
							]),
					),
				).toEqual([
					true,
					"the widget failed",
					{ name: "TypeError", code: "E_WIDGET" },
				]);

				// Rejected values: an update and an argument. The widget keeps its props.
				expect(
					await page.evaluate(async () => {
						try {
							await window.instance.updateProps({
								extra: { list: [1, { bad: Number.NaN }] },
							});
							return "accepted";
						} catch (error) {
							const { code, message } = error as Error & { code?: string };
							return `${code} ${message}`;
						}
					}),
				).toMatch(/^VALIDATION .*extra\.list\.1\.bad/);
				expect(
					await widget.evaluate(async () => {
						try {
							await window.callPage({ bad: new Map() });
							return "accepted";
						} catch (error) {
							const { code, message } = error as Error & { code?: string };
							return `${code} ${message}`;
						}
					}),
				).toMatch(/^VALIDATION .*Map/);
				expect(await latest()).toEqual([1, "new", 6, 7]);

				await page.evaluate(() => window.instance.close());
				expect(errors).toEqual([]);
			});
