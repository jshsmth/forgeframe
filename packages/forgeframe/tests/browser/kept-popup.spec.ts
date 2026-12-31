import { createServer } from "node:http";
import { expect, test } from "@playwright/test";
import { openWebKitWithPopups } from "./keeping-browser";
import { buildLibrary } from "./library-build";
import { closeServers, listen } from "./servers";

/**
 * A popup whose visitor moves between pages with the browser's own Back button,
 * while the page that opened it stays. Only WebKit keeps the pages of such a
 * popup in a way a test can start: Firefox loads them again, and Chromium
 * blocks a popup that no click opened. Playwright's own WebKit pages also never show a
 * new window without a size, as this one does.
 */

/** A step of one page that another page waits for, over the server. */
function createStep() {
	let reach = (): void => undefined;
	const reached = new Promise<void>((resolve) => (reach = resolve));
	return { reached, reach: () => reach() };
}

const SHARED_SCRIPT = `
	import {create, initHost, prop} from "/library.js";
	const props = {pay: prop.function({args: [prop.number()], returns: prop.string()}), label: prop.string().optional()};
	const report = (text) => navigator.sendBeacon("/report", text);
	const track = (name, promise) => promise.then(
		(value) => report(name + ": " + value),
		(error) => report(name + " failed: " + error.message),
	);
	/** Leaves once the page has loaded; earlier, it would replace its history entry. */
	const leave = (go) => document.readyState === "complete"
		? setTimeout(go)
		: addEventListener("load", () => setTimeout(go));
	`;

const firstPage = (
	bankOrigin: string,
) => `<script type="module">${SHARED_SCRIPT}
	const host = initHost({props, consumerOrigins: "*"});
	const hostProps = await host.ready;
	host.onProps(({label}) => report("first page label: " + label));
	const exports = {validate: () => "valid"};
	await host.export(exports);
	const paid = track("first page paid", hostProps.pay(100));
	addEventListener("pageshow", async (event) => {
		if (!event.persisted) return;
		await paid;
		if (sessionStorage.atBank) return;
		sessionStorage.atBank = "yes";
		// The second page has replaced the exports of this one.
		await host.export(exports);
		// Held until the page is back, where its handler calls an export.
		addEventListener("pagehide", () => track("held call", hostProps.pay(5)), {once: true});
		location.href = "${bankOrigin}/";
	});
	leave(() => (location.href = "/second"));
	</script>`;

const SECOND_PAGE = `<script type="module">${SHARED_SCRIPT}
	const hostProps = await initHost({props, consumerOrigins: "*"}).ready;
	await track("second page paid", hostProps.pay(1));
	leave(() => history.back());
	</script>`;

const BANK_PAGE = `<script>
	onload = async () => {
		await fetch("/shown");
		history.back();
	};
	</script>`;

const consumerPage = (hostOrigin: string) => `<div id="mount"></div>
	<script type="module">${SHARED_SCRIPT}
	const exports = prop.object({validate: prop.function({args: [], returns: prop.string()})});
	const firstPayment = Promise.withResolvers();
	const instance = create({tag: "kept-popup", url: "${hostOrigin}/", props, exports})({
		pay(amount) {
			report("run " + amount);
			if (amount === 100) return firstPayment.promise;
			if (amount === 5) {
				track("asked back", instance.exports.validate());
				return "paid 5";
			}
			// Reaches only the second page, so the first one gets it once it is back.
			instance.updateProps({label: "new"});
			// Answers the page that is gone, which has to ask for it again.
			firstPayment.resolve("paid 100");
			return "paid " + amount;
		},
	});
	await instance.render("#mount", "popup");
	await fetch("/when-at-bank");
	track("validated", instance.exports.validate());
	await fetch("/called");
	</script>`;

let consumerOrigin: string;
const reports: string[] = [];

test.beforeAll(async () => {
	const library = await buildLibrary();
	const atBank = createStep();
	const called = createStep();
	const serve = (
		pages: Record<string, string>,
		steps: Record<string, () => unknown> = {},
	) =>
		listen(
			createServer(async (req, res) => {
				const path = req.url ?? "/";
				if (req.method === "POST") {
					let body = "";
					for await (const chunk of req) body += chunk;
					reports.push(body);
				}
				await steps[path]?.();
				const script = library.get(path);
				res.setHeader("Content-Type", script ? "text/javascript" : "text/html");
				res.end(script ?? `<!doctype html>${pages[path] ?? ""}`);
			}),
		);
	const bankOrigin = await serve(
		{ "/": BANK_PAGE },
		{
			"/shown": () => {
				atBank.reach();
				return called.reached;
			},
		},
	);
	const host = await serve({
		"/": firstPage(bankOrigin),
		"/second": SECOND_PAGE,
	});
	consumerOrigin = await serve(
		{ "/": consumerPage(host.replace("127.0.0.1", "localhost")) },
		{ "/when-at-bank": () => atBank.reached, "/called": called.reach },
	);
});

test.afterAll(closeServers);

test("a popup page that Back shows again runs nothing twice and gets what it missed", async ({
	browserName,
}) => {
	test.skip(
		browserName !== "webkit" || process.platform !== "linux",
		"Only Playwright's Linux build of WebKit keeps a popup's page in a test; the integration tests simulate the events",
	);
	const close = await openWebKitWithPopups(consumerOrigin);
	try {
		await expect
			.poll(() => reports, { timeout: 20_000 })
			.toEqual(
				expect.arrayContaining(["validated: valid", "asked back: valid"]),
			);
	} finally {
		await close();
	}

	expect([...reports].sort()).toEqual([
		"asked back: valid",
		"first page label: new",
		"first page paid: paid 100",
		"held call: paid 5",
		"run 1",
		"run 100",
		"run 5",
		"second page paid: paid 1",
		"validated: valid",
	]);
});
