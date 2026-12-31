import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { build } from "vite";
import { entryCode } from "./library-build";
import { closeServers, listen } from "./servers";

/**
 * The wire codec against the plain walk it must match, with this browser's own
 * nodes, events, windows and error texts, and with a window of another site.
 */

let origin: string;
let otherOrigin: string;

test.beforeAll(async () => {
	const script = entryCode(
		await build({
			configFile: false,
			logLevel: "silent",
			define: { __FORGEFRAME_VERSION__: '"0"' },
			resolve: {
				alias: { "@": fileURLToPath(new URL("../../src", import.meta.url)) },
			},
			build: {
				write: false,
				minify: false,
				lib: {
					entry: fileURLToPath(
						new URL("./wire-codec-page.ts", import.meta.url),
					),
					formats: ["es"],
				},
			},
		}),
	);
	const serve = () =>
		createServer((req, res) => {
			const isScript = req.url === "/compare.js";
			res.setHeader("Content-Type", isScript ? "text/javascript" : "text/html");
			res.end(isScript ? script : "<!doctype html><body></body>");
		});
	origin = await listen(serve());
	otherOrigin = await listen(serve());
});

test.afterAll(closeServers);

test("encodes and decodes what the plain walk does", async ({ page }) => {
	await page.goto(origin);
	const { stats, domCount, failures } = await page.evaluate(async (src) => {
		const frame = document.createElement("iframe");
		frame.src = src;
		await new Promise((resolve) => {
			frame.onload = resolve;
			document.body.append(frame);
		});
		const { run } = (await import(
			`${location.origin}/compare.js`
		)) as typeof import("./wire-codec-page");
		if (!frame.contentWindow) throw new Error("Missing frame");
		return run(frame.contentWindow, { every: 61, seeds: 500 });
	}, otherOrigin);
	expect(failures).toEqual([]);
	expect(domCount).toBeGreaterThan(900);
	expect(stats.accepted).toBeGreaterThan(1000);
	expect(stats.rejected).toBeGreaterThan(1000);
});
