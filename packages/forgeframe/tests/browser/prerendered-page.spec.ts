import { createServer } from "node:http";
import { expect, test } from "@playwright/test";
import { startChromium } from "./chromium-process";
import { buildLibrary } from "./library-build";
import { closeServers, listen } from "./servers";

/**
 * A consumer page that Chromium prerenders before the visitor opens it. The
 * browser holds back cross-origin iframes until then. A page cannot be
 * prerendered while a debugger is attached to it, so these pages drive
 * themselves and report to their server.
 */

const INIT_TIMEOUT_MS = 500;

interface Report {
	/** `document.prerendering` when `render()` was called. */
	prerendering: boolean;
	/** Host requests when the visitor opened the page. */
	requestsBeforeVisit: number;
	outcome: string;
	events: string[];
	iframes: number;
	/** `document.prerendering` when `render()` settled. */
	settledPrerendering: boolean;
	/** When the visitor opened the page; 0 if it was never prerendered. */
	activationStart: number;
}

let library: ReadonlyMap<string, string>;

test.skip(
	({ browserName }) => browserName !== "chromium",
	"Only Chromium prerenders pages",
);

test.beforeAll(async () => {
	library = await buildLibrary();
});

test.afterAll(closeServers);

/** Renders on a prerendered page and lets the visitor arrive after `initTimeout`. */
async function visitPrerenderedPage(options: {
	hostPath?: string;
	loading?: "eager" | "lazy";
	bodyParam?: boolean;
}): Promise<Report> {
	const { hostPath = "/", loading = "eager", bodyParam = false } = options;
	const hostRequests: string[] = [];
	const hostOrigin = await listen(
		createServer((req, res) => {
			const script = library.get(req.url ?? "/");
			res.setHeader("Content-Type", script ? "text/javascript" : "text/html");
			if (script) {
				res.end(script);
				return;
			}
			hostRequests.push(req.url ?? "/");
			res.end(
				req.url === "/broken"
					? "<!doctype html><p>No host starts here</p>"
					: `<!doctype html><script type="module">
						import {initHost} from "/library.js";
						await initHost({props:"unchecked",consumerOrigins:"*"}).ready;
						</script>`,
			);
		}),
	);

	let releaseVisit = () => {};
	const pastTimeout = new Promise<void>((resolve) => {
		releaseVisit = resolve;
	});
	let receiveReport = (_report: string) => {};
	const reported = new Promise<string>((resolve) => {
		receiveReport = resolve;
	});
	const consumerOrigin = await listen(
		createServer(async (req, res) => {
			const url = req.url ?? "/";
			const script = library.get(url);
			res.setHeader("Content-Type", script ? "text/javascript" : "text/html");
			if (url === "/past-timeout") releaseVisit();
			// Held until the prerendered page has waited longer than `initTimeout`.
			if (url === "/wait") await pastTimeout;
			if (url.startsWith("/report?"))
				receiveReport(decodeURIComponent(url.slice("/report?".length)));
			if (url === "/requests") {
				res.end(String(hostRequests.length));
				return;
			}
			if (script || url === "/shop") {
				res.end(script ?? shopPage);
				return;
			}
			res.end(landingPage);
		}),
	);
	const landingPage = `<!doctype html>
		<script type="speculationrules">
		{"prerender": [{"urls": ["/shop"], "eagerness": "immediate"}]}
		</script>
		<script type="module">
		await fetch("/wait");
		location.href = "/shop";
		</script>`;
	const shopPage = `<!doctype html><div id="mount"></div><script type="module">
		import {create, prop} from "/library.js";
		const report = {prerendering: document.prerendering, events: []};
		const visited = new Promise((resolve) => {
			if (!document.prerendering) resolve("0");
			document.addEventListener("prerenderingchange", () => {
				// Answered in order, before the held host requests are counted.
				resolve(fetch("/requests").then((response) => response.text()));
			});
		});
		const widget = create({
			tag: "browser-prerendered",
			url: "${hostOrigin}${hostPath}",
			initTimeout: ${INIT_TIMEOUT_MS},
			attributes: {loading: "${loading}"},
			props: {token: {schema: prop.string(), bodyParam: ${bodyParam}}},
		})({token: "abc"});
		for (const name of ["render", "rendered", "error", "close", "closed"])
			widget.event.on(name, () => report.events.push(name));
		const rendering = widget.render("#mount").then(
			() => "rendered", (error) => error.code);
		setTimeout(async () => {
			report.requestsBeforeVisit = Number(
				await (await fetch("/requests")).text());
			await fetch("/past-timeout");
		}, ${INIT_TIMEOUT_MS * 3});
		report.outcome = await rendering;
		report.settledPrerendering = document.prerendering;
		await visited;
		report.iframes = document.querySelectorAll("iframe").length;
		report.activationStart =
			performance.getEntriesByType("navigation")[0].activationStart;
		await fetch("/report?" + encodeURIComponent(JSON.stringify(report)));
		</script>`;

	const browser = await startChromium();
	try {
		await browser.openUnattached(`${consumerOrigin}/`);
		return JSON.parse(await reported) as Report;
	} finally {
		await browser.close();
	}
}

for (const { name, options } of [
	{ name: "an eager iframe", options: {} },
	{ name: "a lazy iframe", options: { loading: "lazy" } },
	{ name: "an iframe opened by POST", options: { bodyParam: true } },
] satisfies {
	name: string;
	options: Parameters<typeof visitPrerenderedPage>[0];
}[]) {
	test(`${name} on a prerendered page renders when the visitor arrives`, async () => {
		const report = await visitPrerenderedPage(options);
		// The condition itself: prerendered past `initTimeout`, then opened, with
		// the host page held back by the browser until then.
		expect(report.prerendering).toBe(true);
		expect(report.activationStart).toBeGreaterThan(INIT_TIMEOUT_MS);
		expect(report.requestsBeforeVisit).toBe(0);

		expect(report.outcome).toBe("rendered");
		expect(report.events).toEqual(["render", "rendered"]);
		expect(report.iframes).toBe(1);
	});
}

test("a broken host on a prerendered page times out after the visitor arrives", async () => {
	const report = await visitPrerenderedPage({ hostPath: "/broken" });
	expect(report.prerendering).toBe(true);
	expect(report.activationStart).toBeGreaterThan(INIT_TIMEOUT_MS);
	expect(report).toMatchObject({
		outcome: "INIT_TIMEOUT",
		settledPrerendering: false,
		events: ["render", "error", "closed"],
		iframes: 0,
	});
});
