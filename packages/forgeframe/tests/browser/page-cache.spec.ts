import { createServer } from "node:http";
import { expect, test } from "@playwright/test";
import { openKeepingBrowser } from "./keeping-browser";
import { buildLibrary } from "./library-build";
import { closeServers, listen } from "./servers";

/**
 * A page with an iframe widget that the browser keeps for the Back button and
 * restores, with the real back/forward cache of each engine.
 */

/** Longer than every timeout of the library, 10 seconds each. */
const STAY_MS = 12_000;

const SHARED_SCRIPT = `
	import {create, initHost, prop} from "/library.js";
	const props = {
		label: prop.string(),
		quote: prop.promise(prop.string()),
		save: prop.function({args: [prop.string(), prop.promise(prop.string()).optional()], returns: prop.string()}),
	};
	const log = [];
	const report = (data) => navigator.sendBeacon("/report", JSON.stringify(data));
	/** Logs how a promise settles. */
	const track = (name, promise) => promise.then(
		() => log.push(name + " done"),
		(error) => log.push(name + " failed: " + error.message),
	);
	const watch = (on) => {
		on("cached", () => log.push("cached"));
		on("restored", ({cachedMs}) => {
			log.push("restored");
			keptFor = cachedMs;
		});
	};
	let keptFor;
	`;

const HOST_SCRIPT = `${SHARED_SCRIPT}
	const host = initHost({props, consumerOrigins: "*"});
	watch(host.on);
	const hostProps = await host.ready;
	host.onProps(({label}) => log.push("label " + label));
	const later = Promise.withResolvers();
	const work = [
		track("open call", hostProps.save("open", later.promise)),
		track("page's promise", hostProps.quote),
	];
	host.on("cached", () => work.push(track("call while leaving", hostProps.save("leaving"))));
	host.on("restored", async () => {
		work.push(track("call after return", hostProps.save("returned")));
		later.resolve("from the host");
		await Promise.all(work);
		report({page: "host", log, keptFor});
	});
	`;

const consumerScript = (hostOrigin: string) => `${SHARED_SCRIPT}
	let finishOpenCall;
	const openCall = Promise.withResolvers();
	const quote = Promise.withResolvers();
	const saved = [];
	const work = [];
	const instance = create({tag: "kept-widget", url: "${hostOrigin}/", props})({
		label: "first",
		quote: quote.promise,
		save(value, later) {
			saved.push(value);
			if (value !== "open") return value;
			work.push(track("widget's promise", later));
			openCall.resolve();
			return new Promise((resolve) => (finishOpenCall = () => resolve(value)));
		},
	});
	watch(instance.event.on);
	instance.event.on("cached", () =>
		work.push(track("update while leaving", instance.updateProps({label: "leaving"}))));
	instance.event.on("restored", async () => {
		work.push(track("update after return", instance.updateProps({label: "returned"})));
		quote.resolve("from the page");
		await Promise.all(work);
		finishOpenCall();
		report({page: "consumer", log, keptFor, saved});
	});
	await instance.render("#mount");
	document.title = "rendered";
	await openCall.promise;
	// Leaving before the page has loaded would replace its history entry.
	const leave = () => setTimeout(() => (location.href = "/next"));
	if (!location.search) {
		if (document.readyState === "complete") leave();
		else addEventListener("load", leave);
	}
	`;

interface Report {
	page: "host" | "consumer";
	log: string[];
	keptFor: number;
	saved?: string[];
}

let consumerOrigin: string;
const reports: Report[] = [];

test.beforeAll(async () => {
	const library = await buildLibrary();
	const serve = (pages: (path: string) => string) =>
		listen(
			createServer(async (req, res) => {
				if (req.method === "POST") {
					let body = "";
					for await (const chunk of req) body += chunk;
					reports.push(JSON.parse(body));
					res.end();
					return;
				}
				const path = (req.url ?? "/").split("?")[0] ?? "/";
				const script = library.get(path);
				res.setHeader("Content-Type", script ? "text/javascript" : "text/html");
				res.end(script ?? `<!doctype html>${pages(path)}`);
			}),
		);
	const host = await serve(
		() => `<p>Widget</p><script type="module">${HOST_SCRIPT}</script>`,
	);
	const hostOrigin = host.replace("127.0.0.1", "localhost");
	consumerOrigin = await serve((path) =>
		path === "/next"
			? `<script>onload = () => setTimeout(() => history.back(), ${STAY_MS})</script>`
			: `<div id="mount"></div><script type="module">${consumerScript(hostOrigin)}</script>`,
	);
});

test.beforeEach(() => {
	reports.length = 0;
});

test.afterAll(closeServers);

test("a page restored after a long stay reports it and finishes its open work", async ({
	browserName,
}) => {
	test.skip(
		browserName === "webkit" && process.platform !== "linux",
		"Only Playwright's Linux build of WebKit starts without its inspector; the integration tests simulate the events",
	);
	const open = openKeepingBrowser[browserName];
	const close = await open?.(consumerOrigin);
	try {
		await expect
			.poll(() => reports.length, { timeout: STAY_MS + 12_000 })
			.toBe(2);
	} finally {
		await close?.();
	}

	const consumer = reports.find(({ page }) => page === "consumer");
	const host = reports.find(({ page }) => page === "host");
	expect(consumer?.log.slice(0, 2)).toEqual(["cached", "restored"]);
	expect(consumer?.log.filter((entry) => entry.startsWith("update"))).toEqual([
		"update while leaving done",
		"update after return done",
	]);
	expect(consumer?.log).toContain("widget's promise done");
	expect(consumer?.log).toHaveLength(5);
	// Each call ran once, also the one that Chromium and Firefox lose.
	expect([...(consumer?.saved ?? [])].sort()).toEqual([
		"leaving",
		"open",
		"returned",
	]);
	expect(host?.log.slice(0, 2)).toEqual(["cached", "restored"]);
	expect([...(host?.log ?? [])].sort()).toEqual([
		"cached",
		"call after return done",
		"call while leaving done",
		"label leaving",
		"label returned",
		"open call done",
		"page's promise done",
		"restored",
	]);
	for (const report of [consumer, host]) {
		expect(report?.keptFor).toBeGreaterThanOrEqual(STAY_MS - 500);
		expect(report?.keptFor).toBeLessThan(STAY_MS + 10_000);
	}
});

test("a load, a reload and a page that Back loads again report nothing", async ({
	page,
}) => {
	const expectRendered = () => expect(page).toHaveTitle("rendered");
	await page.goto(`${consumerOrigin}/?stay`);
	await expectRendered();
	await page.reload();
	await expectRendered();
	await page.goto(`${consumerOrigin}/other?stay`);
	await expectRendered();
	// Playwright turns the cache off, so Back loads the page again.
	await page.goBack();
	await expectRendered();

	expect(reports).toEqual([]);
});
