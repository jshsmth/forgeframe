import { createServer } from "node:http";
import { expect, type Page, test } from "@playwright/test";
import { buildLibrary } from "./library-build";
import { closeServers, listen } from "./servers";

/**
 * When `initTimeout` starts for a `loading="lazy"` iframe. The browser delays
 * the request until the iframe nears the viewport; jsdom loads and lays out
 * nothing.
 */

const INIT_TIMEOUT_MS = 1000;
/** Well past `initTimeout`, so a timer that had started would have fired. */
const PAST_TIMEOUT_MS = 2500;

let consumerOrigin: string;
let hostOrigin: string;
let hostRequests: string[] = [];

test.beforeAll(async () => {
	const library = await buildLibrary();
	consumerOrigin = await listen(
		createServer((req, res) => {
			const script = library.get(req.url ?? "/");
			res.setHeader("Content-Type", script ? "text/javascript" : "text/html");
			res.end(
				script ??
					'<!doctype html><div id="spacer"></div><div id="mount"></div>',
			);
		}),
	);
	hostOrigin = await listen(
		createServer((req, res) => {
			const url = req.url ?? "/";
			const script = library.get(url);
			res.setHeader("Content-Type", script ? "text/javascript" : "text/html");
			if (script) {
				res.end(script);
				return;
			}
			hostRequests.push(url);
			res.end(
				url === "/broken"
					? "<!doctype html><p>No host starts here</p>"
					: `<!doctype html><script type="module">
						import {initHost} from "/library.js";
						await initHost({props:{}, consumerOrigins:"*"}).ready;
						</script>`,
			);
		}),
	);
});

test.beforeEach(() => {
	hostRequests = [];
});

test.afterAll(closeServers);

/** Starts a lazy render `spacer` pixels down the page and records its outcome. */
async function startLazyRender(
	page: Page,
	path: string,
	spacer: number,
): Promise<void> {
	await page.goto(consumerOrigin);
	await page.evaluate(
		async ({ url, spacer, initTimeout }) => {
			const element = document.querySelector<HTMLElement>("#spacer");
			if (!element) throw new Error("Missing spacer");
			element.style.height = `${spacer}px`;
			const libraryUrl = "/library.js";
			const { create } = await import(libraryUrl);
			const instance = create({
				tag: "browser-lazy",
				url,
				initTimeout,
				dimensions: { width: 320, height: 180 },
				attributes: { loading: "lazy" },
				props: {},
			})();
			document.body.dataset.outcome = "pending";
			void instance.render("#mount").then(
				() => {
					document.body.dataset.outcome = "rendered";
				},
				(error: { code?: string }) => {
					document.body.dataset.outcome = error.code ?? "unknown";
				},
			);
		},
		{ url: `${hostOrigin}${path}`, spacer, initTimeout: INIT_TIMEOUT_MS },
	);
}

const scrollToMount = (page: Page) =>
	page.evaluate(() => document.querySelector("#mount")?.scrollIntoView());

test("a lazy iframe far down the page waits for the visitor, then renders", async ({
	page,
}) => {
	await startLazyRender(page, "/", 30_000);
	await page.waitForTimeout(PAST_TIMEOUT_MS);
	await expect(page.locator("body")).toHaveAttribute("data-outcome", "pending");
	expect(hostRequests).toEqual([]);

	await scrollToMount(page);
	await expect(page.locator("body")).toHaveAttribute(
		"data-outcome",
		"rendered",
	);
});

test("a lazy iframe whose page never starts a host times out once it is in view", async ({
	page,
}) => {
	await startLazyRender(page, "/broken", 30_000);
	await page.waitForTimeout(PAST_TIMEOUT_MS);
	await expect(page.locator("body")).toHaveAttribute("data-outcome", "pending");

	await scrollToMount(page);
	await expect(page.locator("body")).toHaveAttribute(
		"data-outcome",
		"INIT_TIMEOUT",
	);
});

test("a lazy iframe loaded before it is in view times out without scrolling", async ({
	page,
}) => {
	const viewport = page.viewportSize();
	if (!viewport) throw new Error("Missing viewport");
	await startLazyRender(page, "/broken", viewport.height + 50);
	await expect(page.locator("body")).toHaveAttribute(
		"data-outcome",
		"INIT_TIMEOUT",
	);
	expect(hostRequests).toEqual(["/broken"]);
});
