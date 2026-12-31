import { createServer } from "node:http";
import { expect, test } from "@playwright/test";
import { openKeepingBrowser } from "./keeping-browser";
import { buildLibrary } from "./library-build";
import { closeServers, listen } from "./servers";

/**
 * Calls between two widgets of a page that the browser keeps for the Back
 * button and restores, with the real back/forward cache of each engine.
 */

/** `alice` calls `bob` before, during and after the stay on another page. */
const hostScript = (name: string) => `
	import {initHost} from "/library.js";
	const host = initHost({props: "unchecked", consumerOrigins: "*"});
	const {start} = await host.ready;
	const restored = new Promise((resolve) => host.on("restored", resolve));
	if ("${name}" === "bob") {
		let listener;
		await host.export({
			async open(next, later) {
				listener = next;
				await restored;
				return {heard: await next("from bob"), later: await later, again: () => next("again")};
			},
			echo: (run) => run,
		});
	} else {
		const find = async () => {
			for (;;) {
				const [peer] = await host.getPeerInstances({allTags: true});
				if (peer?.exports) return peer.exports;
				await new Promise((resolve) => setTimeout(resolve, 20));
			}
		};
		const bob = await find();
		const later = Promise.withResolvers();
		const heard = [];
		const open = bob.open((text) => (heard.push(text), "alice heard " + text), later.promise);
		host.on("cached", () => leaving = bob.echo(() => "sent while leaving"));
		let leaving;
		await start();
		await restored;
		later.resolve("settled after return");
		const result = await open;
		const report = {
			heard: result.heard,
			later: result.later,
			again: await result.again(),
			leaving: await (await leaving)(),
			returned: await (await bob.echo(() => "sent after return"))(),
			listener: heard,
		};
		navigator.sendBeacon("/report", JSON.stringify(report));
	}`;

const consumerScript = (origins: string[]) => `
	import {create, prop} from "/library.js";
	const loaded = new Promise((resolve) => document.readyState === "complete" ? resolve() : addEventListener("load", resolve));
	// Leaving before the page has loaded would replace its history entry.
	const start = () => void loaded.then(() => setTimeout(() => (location.href = "/next"), 100));
	const origins = ${JSON.stringify(origins)};
	for (const [index, name] of ["alice", "bob"].entries())
		await create({tag: "kept-" + name, url: origins[index], peers: origins, props: {start: prop.function({args: []})}})({start}).render("#" + name);
	`;

let consumerOrigin: string;
const reports: unknown[] = [];

test.beforeAll(async () => {
	const library = await buildLibrary();
	const serve = (html: (path: string) => string) =>
		listen(
			createServer(async (req, res) => {
				if (req.method === "POST") {
					let body = "";
					for await (const chunk of req) body += chunk;
					reports.push(JSON.parse(body));
					res.end();
					return;
				}
				const path = req.url ?? "/";
				const script = library.get(path);
				res.setHeader("Content-Type", script ? "text/javascript" : "text/html");
				res.end(script ?? `<!doctype html>${html(path)}`);
			}),
		);
	const module = (script: string) => `<script type="module">${script}</script>`;
	const hosts = await Promise.all(
		["alice", "bob"].map((name) => serve(() => module(hostScript(name)))),
	);
	const origins = hosts.map((host) => host.replace("127.0.0.1", "localhost"));
	consumerOrigin = await serve((path) =>
		path === "/next"
			? "<script>onload = () => setTimeout(() => history.back(), 2000)</script>"
			: `<div id="alice"></div><div id="bob"></div>${module(consumerScript(origins))}`,
	);
});

test.beforeEach(() => {
	reports.length = 0;
});

test.afterAll(closeServers);

test("calls between widgets continue after Back, with their functions and promises", async ({
	browserName,
}) => {
	test.skip(
		browserName === "webkit" && process.platform !== "linux",
		"Only Playwright's Linux build of WebKit starts without its inspector",
	);
	const close = await openKeepingBrowser[browserName]?.(consumerOrigin);
	try {
		await expect.poll(() => reports.length, { timeout: 20_000 }).toBe(1);
	} finally {
		await close?.();
	}
	expect(reports).toEqual([
		{
			heard: "alice heard from bob",
			later: "settled after return",
			again: "alice heard again",
			leaving: "sent while leaving",
			returned: "sent after return",
			listener: ["from bob", "again"],
		},
	]);
});
