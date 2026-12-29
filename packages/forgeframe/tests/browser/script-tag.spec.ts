import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { expect, test } from "@playwright/test";
import { buildGlobalScript } from "./library-build";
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
				props: { amount: ForgeFrame.prop.number(), onPaid: ForgeFrame.prop.function() },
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
					props: { amount: ForgeFrame.prop.number(), onPaid: ForgeFrame.prop.function() },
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
