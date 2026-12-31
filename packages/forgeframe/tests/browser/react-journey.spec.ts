import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { build, type Plugin } from "vite";
import { holdNavigation } from "./hold-navigation";
import { buildLibrary, entryCode } from "./library-build";
import { closeServers, listen } from "./servers";

let consumerOrigin: string;
let hostOrigin: string;

/**
 * Resolves `forgeframe` and `forgeframe/react` to the production build's
 * entries, and their relative imports to its shared chunks.
 */
function productionLibrary(files: ReadonlyMap<string, string>): Plugin {
	const prefix = "\0forgeframe-build:";
	const entries: Record<string, string> = {
		forgeframe: "/library.js",
		"forgeframe/react": "/react.js",
	};
	return {
		name: "forgeframe-production-library",
		resolveId(source, importer) {
			const entry = entries[source];
			if (entry) return prefix + entry;
			if (importer?.startsWith(prefix) && source.startsWith("./"))
				return `${prefix}/${source.slice(2)}`;
			return null;
		},
		load(id) {
			return id.startsWith(prefix) ? files.get(id.slice(prefix.length)) : null;
		},
	};
}

test.beforeAll(async () => {
	const library = await buildLibrary();
	const consumer = await build({
		configFile: false,
		logLevel: "silent",
		plugins: [productionLibrary(library)],
		define: {
			"process.env.NODE_ENV": JSON.stringify("development"),
		},
		build: {
			write: false,
			lib: {
				entry: fileURLToPath(
					new URL("./react-journey-fixture.ts", import.meta.url),
				),
				formats: ["es"],
				fileName: "react-journey",
			},
		},
	});
	const consumerCode = entryCode(consumer);
	consumerOrigin = await listen(
		createServer((req, res) => {
			if (req.url === "/journey.js") {
				res.setHeader("Content-Type", "text/javascript");
				res.end(consumerCode);
				return;
			}
			res.setHeader("Content-Type", "text/html");
			res.end(`<!doctype html><div id="application-sibling">Application content</div>
		<button id="start">Mount</button><button id="update">Update</button>
		<button id="invalid">Invalid</button><button id="recover">Recover</button>
		<button id="default-theme">Default theme</button>
		<button id="use-instance">Use instance</button><output id="instance-result"></output>
		<button id="suspend">Suspend</button><button id="resume">Resume</button>
		<button id="unmount">Unmount</button><output id="callback"></output>
		<div id="mount"></div><script type="module" src="/journey.js"></script>`);
		}),
	);
	hostOrigin = await listen(
		createServer((req, res) => {
			const libraryFile = library.get(req.url ?? "");
			if (libraryFile !== undefined) {
				res.setHeader("Content-Type", "text/javascript");
				res.end(libraryFile);
				return;
			}
			res.setHeader("Content-Type", "text/html");
			res.end(`<!doctype html><output id="snapshot"></output>
		<output id="history"></output>
		<button id="invoke">Call consumer</button><output id="result"></output>
		<script type="module">
		import {initHost,prop} from '/library.js';
		const host = initHost({props:{label:prop.string(), count:prop.number().min(0), theme:prop.string(), onAction:prop.function({args:[prop.string()],returns:prop.string()})}, consumerOrigins:['${consumerOrigin}']});
		const props = await host.ready;
		await host.export({ greet: (name) => 'hello ' + name + ' from ' + props.label });
		const history = [];
		const show = () => {
			const snapshot = props.label + ':' + props.count + ':' + props.theme;
			history.push(snapshot);
			document.getElementById('snapshot').textContent = snapshot;
			document.getElementById('history').textContent = history.join('|');
		};
		show();
		host.onProps(show);
		let calls = 0;
		document.getElementById('invoke').onclick = async () => {
			document.getElementById('result').textContent = await props.onAction('host-click-' + ++calls);
		};
		</script>`);
		}),
	);
});

test.afterAll(closeServers);

for (const strict of [false, true]) {
	test(`React ${strict ? "StrictMode" : "normal"} journey synchronizes, recovers and unmounts across origins`, async ({
		page,
	}) => {
		const pageErrors: string[] = [];
		page.on("pageerror", (error) => pageErrors.push(error.message));
		await page.goto(
			`${consumerOrigin}/?host=${encodeURIComponent(hostOrigin)}&strict=${strict}`,
		);
		await page.locator("#start").click();
		await expect
			.poll(() => page.evaluate(() => window.reactJourney.snapshot()))
			.toMatchObject({
				instances: 1,
				rendered: 1,
				closed: 0,
				errors: [],
				hasRef: true,
				hasInstance: true,
				setups: strict ? 2 : 1,
				cleanups: strict ? 1 : 0,
			});
		await expect(page.locator("#mount iframe")).toHaveCount(1);
		const frame = page.locator("#mount iframe").contentFrame();
		await expect(frame.locator("#snapshot")).toHaveText("initial:1:dark");
		await page.locator("#use-instance").click();
		await expect(page.locator("#instance-result")).toHaveText(
			"hello react from initial",
		);
		await expect(page.locator("#mount iframe")).toHaveCSS("width", "320px");
		await expect(page.locator("#mount iframe")).toHaveCSS("height", "180px");
		await frame.locator("#invoke").click();
		await expect(frame.locator("#result")).toHaveText("initial:host-click-1");
		await expect(page.locator("#callback")).toHaveText("initial:host-click-1");
		await page.locator("#update").click();
		await expect(frame.locator("#snapshot")).toHaveText("updated:2:dark");
		await frame.locator("#invoke").click();
		await expect(frame.locator("#result")).toHaveText("updated:host-click-2");
		await expect(page.locator("#callback")).toHaveText("updated:host-click-2");
		await page.locator("#invalid").click();
		await expect
			.poll(() =>
				page.evaluate(() => window.reactJourney.snapshot().errors.length),
			)
			.toBe(1);
		expect(
			await page.evaluate(() => window.reactJourney.snapshot().errors[0]),
		).toMatch(/count/);
		await expect(frame.locator("#snapshot")).toHaveText("updated:2:dark");
		await frame.locator("#invoke").click();
		await expect(frame.locator("#result")).toHaveText("updated:host-click-3");
		await expect(page.locator("#callback")).toHaveText("updated:host-click-3");
		await page.locator("#recover").click();
		await expect(frame.locator("#snapshot")).toHaveText("recovered:3:dark");
		await frame.locator("#invoke").click();
		await expect(frame.locator("#result")).toHaveText("recovered:host-click-4");
		await expect(page.locator("#callback")).toHaveText(
			"recovered:host-click-4",
		);
		await page.locator("#default-theme").click();
		await expect(frame.locator("#snapshot")).toHaveText("recovered:3:light");
		await page.locator("#unmount").click();
		await expect
			.poll(() => page.evaluate(() => window.reactJourney.snapshot()))
			.toMatchObject({
				instances: 0,
				rendered: 1,
				closed: 1,
				hasRef: false,
				hasInstance: false,
				cleanups: strict ? 2 : 1,
				errors: [expect.stringMatching(/count/)],
			});
		await expect(page.locator("#mount")).toBeEmpty();
		await expect(page.locator("iframe")).toHaveCount(0);
		await expect(page.locator("#application-sibling")).toHaveText(
			"Application content",
		);
		expect(pageErrors).toEqual([]);
	});
}

for (const strict of [false, true]) {
	test(`React ${strict ? "StrictMode" : "normal"} commits made while the frame loads reach the host in order`, async ({
		page,
	}) => {
		const pageErrors: string[] = [];
		page.on("pageerror", (error) => pageErrors.push(error.message));
		// Hold the host document until the second commit is made, so the
		// commit always lands while the frame is still loading.
		const navigation = await holdNavigation(page, `${hostOrigin}/**`);
		await page.goto(
			`${consumerOrigin}/?host=${encodeURIComponent(hostOrigin)}&strict=${strict}`,
		);
		await page.locator("#start").click();
		await expect(page.locator("#mount iframe")).toHaveCount(1);
		await page.locator("#update").click();
		// The second commit lands while the host document is still held.
		await expect
			.poll(() =>
				page.evaluate(() => window.reactJourney.snapshot().committedLabel),
			)
			.toBe("updated");
		expect(
			await page.evaluate(() => window.reactJourney.snapshot().rendered),
		).toBe(0);
		navigation.release();
		const frame = page.locator("#mount iframe").contentFrame();
		await expect(frame.locator("#history")).toHaveText(
			"initial:1:dark|updated:2:dark",
		);
		await expect
			.poll(() => page.evaluate(() => window.reactJourney.snapshot()))
			.toMatchObject({ rendered: 1, errors: [] });
		expect(pageErrors).toEqual([]);
	});
}

for (const strict of [false, true]) {
	test(`React ${strict ? "StrictMode" : "normal"} keeps a widget that Suspense hides behind a fallback`, async ({
		page,
	}) => {
		await page.goto(
			`${consumerOrigin}/?host=${encodeURIComponent(hostOrigin)}&strict=${strict}`,
		);
		await page.locator("#start").click();
		const iframe = page.locator("#mount iframe");
		const frame = iframe.contentFrame();
		await expect(frame.locator("#snapshot")).toHaveText("initial:1:dark");
		// The host shows its props before the consumer has finished the reveal.
		// Hiding the widget earlier would close it before it counts as rendered.
		await expect
			.poll(() => page.evaluate(() => window.reactJourney.snapshot().rendered))
			.toBe(1);
		// A mark in the host's document shows whether it reloads.
		await frame.locator("body").evaluate((body) => {
			body.dataset.sameDocument = "true";
		});

		await page.locator("#suspend").click();
		// The condition itself: React shows the fallback and hides the widget.
		await expect(page.locator("#waiting")).toBeVisible();
		await expect(iframe).toBeHidden();

		await page.locator("#resume").click();
		await expect(page.locator("#waiting")).toHaveCount(0);
		await expect(iframe).toBeVisible();
		await expect(frame.locator("#snapshot")).toHaveText("resumed:5:dark");
		// In development, StrictMode runs every effect again when Suspense reveals
		// a component, so the widget is closed and rendered anew. Without
		// StrictMode, as in production, the widget must stay as the visitor left it.
		await expect(frame.locator('[data-same-document="true"]')).toHaveCount(
			strict ? 0 : 1,
		);
		await frame.locator("#invoke").click();
		await expect(page.locator("#callback")).toHaveText("resumed:host-click-1");
		await expect
			.poll(() => page.evaluate(() => window.reactJourney.snapshot()))
			.toMatchObject({
				instances: 1,
				rendered: strict ? 2 : 1,
				errors: [],
				hasRef: true,
				hasInstance: true,
			});
	});
}
