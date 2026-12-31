import { createServer } from "node:http";
import { expect, test } from "@playwright/test";
import { buildGlobalScript, buildLibrary } from "./library-build";
import { closeServers, listen } from "./servers";

/**
 * A page with two copies of ForgeFrame, the classic script and the ES module,
 * that takes `prop` from one and runs the component with the other. Each build
 * shortens internal property names in its own way, so only the built files show
 * whether one copy can call the other's schemas.
 */

const COPIES = ["script", "module"] as const;

let consumerOrigin: string;
let hostOrigin: string;

/** Loads both copies. The query names the one that each side uses. */
const page = (body: string) => `<!doctype html><div id="mount"></div>
	<script src="/forgeframe.global.js"></script>
	<script type="module">
		import * as module from "/library.js";
		const copies = { script: window.ForgeFrame, module };
		const query = new URLSearchParams(location.search);
		const { prop } = copies[query.get("prop")];
		const { create, initHost } = copies[query.get("run")];
		const props = {
			onPaid: prop.function({ args: [prop.string()], returns: prop.number() }),
		};
		${body}
	</script>`;

test.beforeAll(async () => {
	const files = new Map(await buildLibrary());
	files.set("/forgeframe.global.js", await buildGlobalScript());
	const serve = (html: string) =>
		listen(
			createServer((req, res) => {
				const file = files.get(req.url ?? "/");
				res.setHeader("Content-Type", file ? "text/javascript" : "text/html");
				res.end(file ?? html);
			}),
		);

	consumerOrigin = await serve(
		page(`
			const Payment = create({ tag: "mixed-copies", url: query.get("host"), props });
			window.paid = [];
			const payment = Payment({
				onPaid: (receipt) => window.paid.push(receipt),
			});
			const exported = new Promise((resolve) => payment.event.once("exports", resolve));
			await payment.render("#mount");
			window.pay = (await exported).pay;`),
	);
	hostOrigin = await serve(
		page(`
			const host = initHost({ props, consumerOrigins: "*" });
			const { onPaid } = await host.ready;
			await host.export({
				pay: (receipt) => onPaid(receipt).catch((error) => error.message),
			});`),
	);
});

test.afterAll(closeServers);

for (const side of ["consumer", "host"] as const)
	for (const schemas of COPIES) {
		const runtime = schemas === "script" ? "module" : "script";
		test(`the ${side}'s ${runtime} copy checks calls with schemas of its ${schemas} copy`, async ({
			page,
		}) => {
			const mixed = `prop=${schemas}&run=${runtime}`;
			const same = "prop=module&run=module";
			const host = `${hostOrigin}/?${side === "host" ? mixed : same}`;
			await page.goto(
				`${consumerOrigin}/?${side === "consumer" ? mixed : same}&host=${encodeURIComponent(host)}`,
			);
			await page.waitForFunction(() => "pay" in window);

			const outcome = await page.evaluate(async () => {
				const { pay, paid } = window as unknown as {
					pay(receipt: unknown): Promise<unknown>;
					paid: unknown[];
				};
				return { good: await pay("receipt-1"), bad: await pay(5), paid };
			});
			expect(outcome).toEqual({
				good: 1,
				bad: "Validation failed: args.0: Expected string, got number",
				paid: ["receipt-1"],
			});
		});
	}
