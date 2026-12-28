import { createServer } from "node:http";
import { expect, type Page, test } from "@playwright/test";
import { holdNavigation } from "./hold-navigation";
import { buildLibrary } from "./library-build";
import { closeServers, listen } from "./servers";

/**
 * The loading content a popup shows until its host page arrives. The popup
 * opens blank, so the consumer page can draw in it, and then navigates.
 */

/** The popup, kept by the consumer page: only its opener can read it while blank. */
declare const window: Window & typeof globalThis & { popup: Window | null };

let consumerOrigin: string;
let hostOrigin: string;
let hostReferrers: (string | undefined)[];

const NONCE = "loading-nonce";

test.beforeAll(async () => {
	const library = await buildLibrary();
	consumerOrigin = await listen(
		createServer((req, res) => {
			const script = library.get(req.url ?? "/");
			res.setHeader("Content-Type", script ? "text/javascript" : "text/html");
			// The blank popup inherits this policy.
			if (req.url === "/csp")
				res.setHeader(
					"Content-Security-Policy",
					`style-src 'nonce-${NONCE}'; script-src 'self' 'unsafe-eval'`,
				);
			res.end(script ?? '<!doctype html><div id="mount"></div>');
		}),
	);
	hostReferrers = [];
	hostOrigin = await listen(
		createServer((req, res) => {
			const script = library.get(req.url ?? "/");
			res.setHeader("Content-Type", script ? "text/javascript" : "text/html");
			if (req.url === "/host") hostReferrers.push(req.headers.referer);
			res.end(
				script ??
					`<!doctype html><title>host</title><script type="module">
			import {initHost} from "/library.js";
			await initHost({props:{}, consumerOrigins:"*"}).ready;
			</script>`,
			);
		}),
	);
});

test.afterAll(closeServers);

/** Opens a popup whose host page is held, and returns it with its render. */
async function openHeldPopup(
	page: Page,
	options: { path?: string; custom?: boolean },
) {
	await page.goto(`${consumerOrigin}${options.path ?? "/"}`);
	// The held request belongs to the popup, so hold it for the whole context.
	const navigation = await holdNavigation(page.context(), `${hostOrigin}/host`);
	const popupOpened = page.waitForEvent("popup");
	const rendering = page.evaluate(
		async ({ url, custom, nonce }) => {
			const libraryUrl = "/library.js";
			const { create } = await import(libraryUrl);
			const open = window.open.bind(window);
			window.open = (...args) => {
				window.popup = open(...args);
				return window.popup;
			};
			return create({
				tag: "browser-popup-loading",
				url,
				context: "popup",
				initTimeout: 20_000,
				cspNonce: nonce,
				props: {},
				...(custom
					? {
							popupPrerenderTemplate: ({ doc }: { doc: Document }) => {
								const text = doc.createElement("p");
								text.id = "custom-loading";
								text.textContent = "Connecting to your bank";
								return text;
							},
						}
					: {}),
			})()
				.render("#mount")
				.then(
					() => "rendered",
					(error: Error) => error.message,
				);
		},
		{
			url: `${hostOrigin}/host`,
			custom: options.custom ?? false,
			nonce: NONCE,
		},
	);
	const popup = await popupOpened;
	await expect.poll(navigation.requested).toBe(true);
	return { navigation, popup, rendering };
}

for (const path of ["/", "/csp"]) {
	test(`a popup shows the default spinner until its host loads, from ${path}`, async ({
		page,
	}) => {
		const { navigation, popup, rendering } = await openHeldPopup(page, {
			path,
		});
		// The spinner's keyframes apply, so it is drawn and animated.
		expect(
			await page.evaluate(() => {
				const spinner =
					window.popup?.document.body.firstElementChild?.firstElementChild;
				return (
					spinner && {
						drawn: spinner.getBoundingClientRect().width > 0,
						animations: spinner.getAnimations().length,
					}
				);
			}),
		).toEqual({ drawn: true, animations: 1 });

		navigation.release();
		expect(await rendering).toBe("rendered");
		expect(await popup.title()).toBe("host");
		expect(hostReferrers.at(-1)).toBe(`${consumerOrigin}/`);
	});
}

test("popupPrerenderTemplate replaces the popup's loading content", async ({
	page,
}) => {
	const { navigation, popup, rendering } = await openHeldPopup(page, {
		custom: true,
	});
	expect(
		await page.evaluate(
			() =>
				window.popup?.document.querySelector("#custom-loading")?.textContent,
		),
	).toBe("Connecting to your bank");
	expect(await page.locator("#custom-loading").count()).toBe(0);
	navigation.release();
	expect(await rendering).toBe("rendered");
	expect(await popup.locator("#custom-loading").count()).toBe(0);
});
