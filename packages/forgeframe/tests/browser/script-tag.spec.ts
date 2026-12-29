import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { expect, test } from "@playwright/test";
import { buildGlobalScript, buildLibrary } from "./library-build";
import { closeServers, listen } from "./servers";

/**
 * Pages that load the classic script and use `window.ForgeFrame`, with no
 * modules and no bundler. Both pages send a policy that allows only their own
 * nonced scripts, and the consumer checks the file's hash.
 */

let consumerOrigin: string;
let hostOrigin: string;

const NONCE = "script-tag-nonce";

test.beforeAll(async () => {
	const script = await buildGlobalScript();
	const integrity = `sha384-${createHash("sha384").update(script).digest("base64")}`;
	const wrongIntegrity = `sha384-${createHash("sha384").update(`${script} `).digest("base64")}`;

	const serve = (page: (url: string) => string) =>
		createServer((req, res) => {
			const url = req.url ?? "/";
			if (url === "/forgeframe.global.js") {
				// A CDN is another origin, so the integrity check needs CORS.
				res.setHeader("Access-Control-Allow-Origin", "*");
				res.setHeader("Content-Type", "text/javascript");
				res.end(script);
				return;
			}
			res.setHeader("Content-Type", "text/html");
			res.setHeader(
				"Content-Security-Policy",
				`script-src 'nonce-${NONCE}'; object-src 'none'; base-uri 'none'`,
			);
			res.end(page(url));
		});

	const cdnOrigin = await listen(serve(() => ""));
	const library = (hash: string) =>
		`<script nonce="${NONCE}" src="${cdnOrigin}/forgeframe.global.js" integrity="${hash}" crossorigin="anonymous"></script>`;

	hostOrigin = await listen(
		serve(
			() => `<!doctype html><title>host</title>${library(integrity)}
			<p id="amount"></p><button id="pay">Pay</button>
			<script nonce="${NONCE}">
			const host = ForgeFrame.initHost({
				props: { amount: ForgeFrame.prop.number(), onPaid: ForgeFrame.prop.function({ args: [ForgeFrame.prop.string()] }) },
				consumerOrigins: ["${consumerOrigin}"],
			});
			const show = ({ amount }) => {
				document.querySelector("#amount").textContent = String(amount);
			};
			host.onProps(show);
			host.ready.then((props) => {
				show(props);
				document.querySelector("#pay").onclick = async () => {
					await props.onPaid("receipt-1");
					await host.close();
				};
			});
			</script>`,
		),
	);
	consumerOrigin = await listen(
		serve(
			(
				url,
			) => `<!doctype html>${library(url === "/changed" ? wrongIntegrity : integrity)}
			<button id="open">Open</button><button id="more">More</button>
			<div id="mount"></div><p id="result"></p>
			<script nonce="${NONCE}">
			const result = document.querySelector("#result");
			if (!window.ForgeFrame) {
				result.textContent = "not loaded";
			} else {
				const Payment = ForgeFrame.create({
					tag: "browser-script-tag",
					url: "${hostOrigin}/",
					props: { amount: ForgeFrame.prop.number(), onPaid: ForgeFrame.prop.function({ args: [ForgeFrame.prop.string()] }) },
				});
				let payment;
				document.querySelector("#open").onclick = () => {
					payment = Payment({
						amount: 24,
						onPaid: (receipt) => { result.textContent = receipt; },
					});
					payment.event.on("closed", () => { result.textContent += " closed"; });
					payment.render("#mount", location.hash.slice(1));
				};
				document.querySelector("#more").onclick = () => payment.updateProps({ amount: 48 });
			}
			</script>`,
		),
	);
});

test.afterAll(closeServers);

for (const context of ["iframe", "popup"] as const) {
	test(`two classic-script pages exchange props and callbacks in a ${context}`, async ({
		page,
	}) => {
		await page.goto(`${consumerOrigin}/#${context}`);
		const popup = context === "popup" ? page.waitForEvent("popup") : undefined;
		await page.locator("#open").click();
		const host = popup
			? await popup
			: page.locator("#mount iframe").first().contentFrame();
		await expect(host.locator("#amount")).toHaveText("24");
		await page.locator("#more").click();
		await expect(host.locator("#amount")).toHaveText("48");
		await host.locator("#pay").click();
		await expect(page.locator("#result")).toHaveText("receipt-1 closed");
	});
}

test("two copies of the script on one page run the same component apart", async ({
	page,
}) => {
	await page.goto(`${consumerOrigin}/#iframe`);
	const separate = await page.evaluate(async () => {
		type Library = typeof import("../../src/index");
		const global = window as unknown as { ForgeFrame: Library };
		const first = global.ForgeFrame;
		const original = document.querySelector<HTMLScriptElement>("script[src]");
		const again = document.createElement("script");
		again.src = original?.src ?? "";
		again.nonce = original?.nonce ?? "";
		await new Promise((resolve, reject) => {
			again.onload = resolve;
			again.onerror = reject;
			document.head.append(again);
		});
		const second = global.ForgeFrame;
		document
			.querySelector("#mount")
			?.insertAdjacentHTML("afterend", '<div id="second"></div>');
		Object.assign(window, { second });
		return first !== second;
	});
	// The condition itself: the second copy replaced the first one's global.
	expect(separate).toBe(true);

	await page.locator("#open").click();
	await page.evaluate(async (url) => {
		const { second } = window as unknown as {
			second: typeof import("../../src/index");
		};
		const { create, prop } = second;
		const instance = create({
			tag: "browser-script-tag",
			url: `${url}/`,
			props: {
				amount: prop.number(),
				onPaid: prop.function({ args: [prop.string()] }),
			},
		})({ amount: 7, onPaid: () => undefined });
		Object.assign(window, { secondInstance: instance });
		await instance.render("#second");
	}, hostOrigin);
	const first = page.locator("#mount iframe").contentFrame();
	const second = page.locator("#second iframe").contentFrame();
	await expect(first.locator("#amount")).toHaveText("24");
	await expect(second.locator("#amount")).toHaveText("7");

	await page.locator("#more").click();
	await expect(first.locator("#amount")).toHaveText("48");
	await expect(second.locator("#amount")).toHaveText("7");

	await page.evaluate(() =>
		(
			window as unknown as { secondInstance: { close(): Promise<void> } }
		).secondInstance.close(),
	);
	await expect(page.locator("#second iframe")).toHaveCount(0);
	await first.locator("#pay").click();
	await expect(page.locator("#result")).toHaveText("receipt-1 closed");
});

test("the browser refuses a file that does not match its integrity hash", async ({
	page,
}) => {
	await page.goto(`${consumerOrigin}/changed`);
	await expect(page.locator("#result")).toHaveText("not loaded");
});

test("the script adds only the ForgeFrame global, with the root entry's exports", async ({
	page,
}) => {
	await page.goto(`${consumerOrigin}/blank`);
	const added = await page.evaluate(
		async ({ url, nonce }) => {
			const frame = document.createElement("iframe");
			document.body.append(frame);
			const view = frame.contentWindow as (Window & typeof globalThis) | null;
			if (!view) throw new Error("Missing frame window");
			const before = new Set(Object.getOwnPropertyNames(view));
			const script = view.document.createElement("script");
			script.nonce = nonce;
			script.src = url;
			await new Promise((resolve, reject) => {
				script.onload = resolve;
				script.onerror = reject;
				view.document.body.append(script);
			});
			const names = Object.getOwnPropertyNames(view).filter(
				(name) => !before.has(name),
			);
			const library = Reflect.get(view, "ForgeFrame") as object;
			return { names, exports: Object.keys(library).sort() };
		},
		{ url: `${consumerOrigin}/forgeframe.global.js`, nonce: NONCE },
	);
	expect(added.names).toEqual(["ForgeFrame"]);
	expect(added.exports).toEqual([
		"ForgeFrameError",
		"VERSION",
		"closeAll",
		"create",
		"initHost",
		"isHost",
		"prop",
	]);
});

/** The guide's HTML blocks, in page order: a consumer then a host, per kind. */
const guideExamples = [
	...readFileSync(
		new URL("../../../../docs/guide/script-tag.md", import.meta.url),
		"utf8",
	).matchAll(/```html\n([\s\S]*?)```/g),
].map(([, html]) => html ?? "");

for (const [kind, first] of [
	["classic script", 0],
	["ES module", 2],
] as const) {
	test(`the guide's ${kind} examples work as written`, async ({ page }) => {
		const [consumer, host] = guideExamples.slice(first, first + 2);
		if (!consumer || !host) throw new Error(`Missing ${kind} examples`);
		const script = await buildGlobalScript();
		const library = await buildLibrary();
		const hash = createHash("sha384").update(script).digest("base64");
		await page.context().route("https://cdn.jsdelivr.net/**", (route) => {
			const file = route.request().url().split("/dist/")[1] ?? "";
			const body =
				file === "forgeframe.global.js"
					? script
					: library.get(file === "forgeframe.js" ? "/library.js" : `/${file}`);
			return route.fulfill({
				status: body ? 200 : 404,
				contentType: "text/javascript",
				headers: { "Access-Control-Allow-Origin": "*" },
				body: body ?? "",
			});
		});
		const serve = (html: string) => ({
			contentType: "text/html",
			// Only the published file's hash is unknown until it is released.
			body: `<!doctype html>${html.replaceAll("REPLACE_WITH_THE_HASH", hash)}`,
		});
		await page
			.context()
			.route("https://shop.example.com/**", (route) =>
				route.fulfill(serve(consumer)),
			);
		await page
			.context()
			.route("https://pay.example.com/**", (route) =>
				route.fulfill(serve(host)),
			);
		const completed = page.waitForEvent("console", (message) =>
			message.text().startsWith("Payment complete:"),
		);

		await page.goto("https://shop.example.com/");
		const frame = page.locator("#payment iframe").first().contentFrame();
		await expect(frame.locator("#total")).toHaveText("$99.99");
		await frame.locator("#pay").click();

		await completed;
		await expect(page.locator("#payment iframe")).toHaveCount(0);
	});
}
