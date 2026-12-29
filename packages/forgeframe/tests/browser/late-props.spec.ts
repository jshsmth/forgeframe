import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { expect, type Frame, type Page, test } from "@playwright/test";
import { build } from "vite";
import { hostFrame } from "./host-frame";
import { buildLibrary, entryCode } from "./library-build";
import { closeServers, listen } from "./servers";

/**
 * The guide's rule for `host.onProps()`: it never replays, so a host that
 * subscribes late must read the live props object. In every case the
 * consumer's `onStart` callback changes `count` from 1 to 2 and returns 2.
 */

let consumerOrigin: string;
let hostOrigin: string;

const HOST_SCRIPTS = {
	before: `
		host.onProps((next) => log.push(next.count));
		const props = await host.ready;
		log.push("ready");
		await props.onStart();`,
	directlyAfter: `
		const props = await host.ready;
		host.onProps((next) => log.push(next.count));
		await props.onStart();`,
	late: `
		const props = await host.ready;
		await props.onStart();
		while (props.count !== 2) await new Promise((r) => setTimeout(r, 10));
		host.onProps((next) => log.push(next.count));
		log.push("live " + props.count);`,
	returned: `
		const props = await host.ready;
		log.push("answer " + (await props.onStart()));`,
	react: `
		import {createElement,createRoot,useEffect,useState} from "/react-host.js";
		const live = await host.ready;
		const stale = { ...live };
		await live.onStart();
		while (live.count !== 2) await new Promise((r) => setTimeout(r, 10));
		const Host = ({ read }) => {
			const [props, setProps] = useState(stale);
			useEffect(() => {
				if (read) setProps({ ...live });
				return host.onProps((next) => setProps(next));
			}, []);
			return createElement("output", null, props.count);
		};
		for (const id of ["subscribe-only", "read-live"]) {
			const root = document.body.appendChild(document.createElement("div"));
			root.id = id;
			createRoot(root).render(createElement(Host, { read: id === "read-live" }));
		}`,
} as const;

test.beforeAll(async () => {
	const files = new Map(await buildLibrary());
	const react = await build({
		configFile: false,
		logLevel: "silent",
		define: { "process.env.NODE_ENV": JSON.stringify("production") },
		build: {
			write: false,
			lib: {
				entry: fileURLToPath(new URL("./late-props-react.ts", import.meta.url)),
				formats: ["es"],
				fileName: "react-host",
			},
		},
	});
	files.set("/react-host.js", entryCode(react));
	const serve = (page: (path: string) => string) =>
		listen(
			createServer((req, res) => {
				const path = req.url ?? "/";
				const script = files.get(path);
				res.setHeader("Content-Type", script ? "text/javascript" : "text/html");
				res.end(script ?? page(path.slice(1)));
			}),
		);
	consumerOrigin = await serve(() => '<!doctype html><div id="mount"></div>');
	hostOrigin = await serve(
		(name) => `<!doctype html><body><script type="module">
		import {initHost,prop} from "/library.js";
		const log = window.log = [];
		const host = initHost({props:{count:prop.number(), onStart:prop.function({args:[],returns:prop.number()})}, consumerOrigins:"*"});
		${HOST_SCRIPTS[name as keyof typeof HOST_SCRIPTS] ?? ""}
		</script>`,
	);
});

test.afterAll(closeServers);

async function renderHost(
	page: Page,
	script: keyof typeof HOST_SCRIPTS,
): Promise<Frame> {
	await page.goto(consumerOrigin);
	await page.evaluate(async (url) => {
		const libraryUrl = "/library.js";
		const { create, prop } = await import(libraryUrl);
		const instance = create({
			tag: "browser-late-props",
			url,
			props: {
				count: prop.number(),
				onStart: prop.function({ args: [], returns: prop.number() }),
			},
		})({
			count: 1,
			onStart: () => {
				void instance.updateProps({ count: 2 });
				return 2;
			},
		});
		Object.assign(window, { instance });
		await instance.render("#mount");
	}, `${hostOrigin}/${script}`);
	return hostFrame(page, hostOrigin);
}

const readLog = (host: Frame) =>
	host.evaluate(() => (window as unknown as { log: unknown[] }).log);

const sendCount = (page: Page, count: number) =>
	page.evaluate(
		(count) =>
			(
				window as unknown as {
					instance: { updateProps(patch: { count: number }): Promise<void> };
				}
			).instance.updateProps({ count }),
		count,
	);

test("a subscription made before ready receives the first props and every update", async ({
	page,
}) => {
	const host = await renderHost(page, "before");
	await expect.poll(() => readLog(host)).toEqual([1, "ready", 2]);
});

test("a subscription made directly after ready receives every update", async ({
	page,
}) => {
	const host = await renderHost(page, "directlyAfter");
	await expect.poll(() => readLog(host)).toEqual([2]);
});

test("a late subscription receives only later updates, while the live props are current", async ({
	page,
}) => {
	const host = await renderHost(page, "late");
	await expect.poll(() => readLog(host)).toEqual(["live 2"]);
	await sendCount(page, 3);
	expect(await readLog(host)).toEqual(["live 2", 3]);
});

test("a startup callback can return the new value", async ({ page }) => {
	const host = await renderHost(page, "returned");
	await expect.poll(() => readLog(host)).toEqual(["answer 2"]);
});

test("a React host that reads the live props when its effect subscribes shows a missed update", async ({
	page,
}) => {
	const host = await renderHost(page, "react");
	await expect(host.locator("#read-live output")).toHaveText("2");
	await expect(host.locator("#subscribe-only output")).toHaveText("1");
	await sendCount(page, 3);
	await expect(host.locator("#read-live output")).toHaveText("3");
	await expect(host.locator("#subscribe-only output")).toHaveText("3");
});
