import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { build } from "vite";
import { hostFrame } from "./host-frame";
import { buildLibrary, buildOutput, entryCode } from "./library-build";
import { closeServers, listen } from "./servers";

let consumerOrigin: string;
let hostOrigin: string;

test.beforeAll(async () => {
	// Several Vite builds run here, once per worker.
	test.setTimeout(120_000);
	const files = new Map<string, string | Uint8Array>();
	const consumerFiles = new Map<string, string | Uint8Array>();
	const scripts: { library: ReadonlyMap<string, string>; logger: string } = {
		library: new Map(),
		logger: "",
	};
	// Reserve both origins first: the host build allowlists the consumer origin.
	[hostOrigin, consumerOrigin] = await Promise.all([
		listen(
			createServer((req, res) => {
				const path = new URL(req.url ?? "/", "http://fixture.invalid").pathname;
				const file = files.get(path === "/" ? "index.html" : path.slice(1));
				if (file === undefined) {
					res.statusCode = 404;
					res.end();
					return;
				}
				res.setHeader(
					"Content-Type",
					path.endsWith(".js") ? "text/javascript" : "text/html",
				);
				res.end(file);
			}),
		),
		listen(
			createServer((req, res) => {
				const path = new URL(req.url ?? "/", "http://fixture.invalid").pathname;
				const consumerFile = consumerFiles.get(
					path === "/company" ||
						path === "/editor" ||
						path === "/tests" ||
						path.startsWith("/tests/")
						? "index.html"
						: path.slice(1),
				);
				if (consumerFile !== undefined) {
					res.setHeader(
						"Content-Type",
						path.endsWith(".js")
							? "text/javascript"
							: path.endsWith(".css")
								? "text/css"
								: "text/html",
					);
					res.end(consumerFile);
					return;
				}
				const script =
					req.url === "/logger.js"
						? scripts.logger
						: scripts.library.get(req.url ?? "");
				if (script !== undefined) {
					res.setHeader("Content-Type", "text/javascript");
					res.end(script);
					return;
				}
				res.setHeader("Content-Type", "text/html");
				res.end(
					'<!doctype html><button id="open">Open</button><div id="mount"></div><div id="event-log"></div>',
				);
			}),
		),
	]);
	const [library, host, logger, consumer] = await Promise.all([
		buildLibrary(),
		build({
			configFile: fileURLToPath(
				new URL("../../../playground/vite.config.host.ts", import.meta.url),
			),
			logLevel: "silent",
			define: {
				"import.meta.env.VITE_CONSUMER_URL": JSON.stringify(consumerOrigin),
			},
			build: { write: false },
		}),
		build({
			configFile: false,
			logLevel: "silent",
			build: {
				write: false,
				lib: {
					entry: fileURLToPath(
						new URL("../../../playground/consumer/logger.ts", import.meta.url),
					),
					formats: ["es"],
					fileName: "logger",
				},
			},
		}),
		build({
			configFile: fileURLToPath(
				new URL("../../../playground/vite.config.consumer.ts", import.meta.url),
			),
			logLevel: "silent",
			define: {
				"import.meta.env.VITE_HOST_URL": JSON.stringify(hostOrigin),
			},
			build: { write: false },
		}),
	]);
	for (const [target, result] of [
		[files, host],
		[consumerFiles, consumer],
	] as const) {
		for (const entry of buildOutput(result))
			target.set(
				entry.fileName,
				entry.type === "chunk" ? entry.code : entry.source,
			);
	}
	scripts.library = library;
	scripts.logger = entryCode(logger);
});
test.afterAll(closeServers);

for (const context of ["iframe", "popup"] as const) {
	test(`${context} playground displays cross-window markup literally and preserves controls`, async ({
		page,
	}) => {
		const markup = '<img src="missing" data-injected="yes"> & <svg></svg>';
		const key = 'extra" data-injected="key"><svg>';
		const pageErrors: string[] = [];
		page.on("pageerror", (error) => pageErrors.push(error.message));
		await page.goto(consumerOrigin);
		const state = await page.evaluateHandle(
			async ({ hostOrigin, context, markup, key }) => {
				const libraryUrl = "/library.js";
				const loggerUrl = "/logger.js";
				const { create, prop }: typeof import("../../src/index") = await import(
					libraryUrl
				);
				const { log } = await import(loggerUrl);
				const instance = create({
					tag: "browser-playground-text",
					url: hostOrigin,
					props: {
						name: prop.string(),
						count: prop.number(),
						[key]: prop.string(),
						onGreet: prop.function(),
					},
				})({
					name: markup,
					count: 7,
					[key]: markup,
					onGreet: (message: string) => log(message, "success"),
				});
				const state: {
					instance: typeof instance;
					outcome?: Promise<void>;
				} = { instance };
				document.getElementById("open")?.addEventListener("click", () => {
					state.outcome = instance.render("#mount", context);
				});
				return state;
			},
			{ hostOrigin, context, markup, key },
		);
		const opened = context === "popup" ? page.waitForEvent("popup") : null;
		await page.locator("#open").click();
		const popup = await opened;
		popup?.on("pageerror", (error) => pageErrors.push(error.message));
		await state.evaluate((opened) => opened.outcome);
		const host = popup ?? (await hostFrame(page, hostOrigin));
		if (popup) {
			// Window chrome differs by engine and OS; the content box stays close.
			const size = await popup.evaluate(() => ({
				width: innerWidth,
				height: innerHeight,
			}));
			expect(size.width).toBeGreaterThanOrEqual(480);
			expect(size.width).toBeLessThanOrEqual(500);
			expect(size.height).toBeGreaterThanOrEqual(420);
			expect(size.height).toBeLessThanOrEqual(500);
		}
		expect(
			await host.evaluate(
				(key) => document.getElementById(`prop-${key}`)?.textContent,
				key,
			),
		).toBe(markup);
		// Injected nodes must never exist, even briefly, so count once.
		expect(await host.locator("[data-injected], img").count()).toBe(0);
		await host.locator("#btn-greet").click();
		await expect(page.locator(".log-entry .message")).toHaveText(
			`Hello! Name: ${markup}, Count: 7`,
		);
		expect(await page.locator("[data-injected], img, svg").count()).toBe(0);
		await state.evaluate(({ instance }) =>
			instance.updateProps({ name: '<b data-injected="update">updated</b>' }),
		);
		await expect(host.locator("#prop-name")).toHaveText(
			'<b data-injected="update">updated</b>',
		);
		expect(await host.locator("[data-injected]").count()).toBe(0);
		await host.locator("#btn-export").click();
		await expect
			.poll(() => state.evaluate(({ instance }) => instance.exports))
			.toMatchObject({ data: { count: 7 } });
		await host.locator("#btn-close").click();
		await expect(page.locator("#mount iframe")).toHaveCount(0);
		if (popup) await expect.poll(() => popup.isClosed()).toBe(true);
		expect(pageErrors).toEqual([]);
	});
}

test("playground rejects reserved prop names and renders after a valid addition", async ({
	page,
}) => {
	const errors: string[] = [];
	page.on("pageerror", (error) => {
		errors.push(error.message);
	});
	await page.goto(`${consumerOrigin}/editor`);
	await page.locator("#btn-add-prop").click();
	for (const name of ["then", "children"]) {
		await page.locator("#new-prop-name").fill(name);
		await page.locator("#btn-confirm-add").click();
		await expect(page.locator(".log-entry.error .message").last()).toHaveText(
			"A non-reserved prop name is required",
		);
		await expect(page.locator(`input[data-prop="${name}"]`)).toHaveCount(0);
	}
	await page.locator("#new-prop-name").fill("customName");
	await page.locator("#btn-confirm-add").click();
	await page.locator('input[data-prop="customName"]').fill("recovered");
	await page.locator("#btn-render").click();
	await expect(page.locator("#status-text")).toHaveText("Rendered");
	const host = await hostFrame(page, hostOrigin);
	// The host page lists each received prop.
	await expect(host.locator("#prop-customName")).toHaveText("recovered");
	await page.locator("#btn-close").click();
	await expect(page.locator("iframe")).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("playground Set applies an edit when blur refreshes the code preview", async ({
	page,
}) => {
	await page.goto(`${consumerOrigin}/editor`);
	await page.locator('input[data-prop="name"]').fill("initial");
	await page.locator("#btn-render").click();
	await expect(page.locator("#status-text")).toHaveText("Rendered");
	const host = await hostFrame(page, hostOrigin);
	await expect(host.locator("#prop-name")).toHaveText("initial");
	await page
		.locator('input[data-prop="name"]')
		.fill('updated "quoted" <b>value</b>');
	await expect(page.locator("#configuration-summary")).toContainText(
		"Draft changes pending",
	);
	await expect(host.locator("#prop-name")).toHaveText("initial");
	const setButton = page.locator('button[data-update-prop="name"]');
	// Read the layout only once the button has settled in the viewport.
	await expect(setButton).toBeInViewport();
	const bounds = await setButton.boundingBox();
	if (!bounds) throw new Error("Missing Set button");
	// Use physical pointer events without locator retries after blur.
	await page.mouse.click(
		bounds.x + bounds.width / 2,
		bounds.y + bounds.height / 2,
	);
	await expect(host.locator("#prop-name")).toHaveText(
		'updated "quoted" <b>value</b>',
	);
	await expect(page.locator("#code-output")).toContainText(
		JSON.stringify('updated "quoted" <b>value</b>'),
	);
	await expect(page.locator("#configuration-summary")).toContainText(
		"Draft matches the running instance",
	);
	await page.getByRole("button", { name: "Popup", exact: true }).click();
	await expect(page.locator("#configuration-summary")).toContainText(
		"Running: Iframe / embedded. Draft changes pending",
	);
	await expect(page.locator("[data-remove-prop]")).toHaveCount(0);
	await page.locator("#btn-close").click();
	await expect(page.locator("iframe")).toHaveCount(0);
	await expect(page.locator("[data-remove-prop]")).toHaveCount(2);
});

test("editor highlights its code with no external request", async ({
	page,
}) => {
	await page.route("https://**/*", (route) => route.abort());
	await page.goto(`${consumerOrigin}/editor`);
	const code = page.locator("#code-output");
	const keyword = code.locator(".token.keyword").first();
	await expect(keyword).toHaveText("import");
	// The theme colors keywords; unstyled tokens inherit the code color.
	await expect(keyword).toHaveCSS("color", "rgb(0, 119, 170)");
	// The theme sets its own spacing and size, which the panel must override.
	const pre = page.locator(".code-preview pre");
	await expect(pre).toHaveCSS("padding", "12px");
	await expect(pre).toHaveCSS("font-size", "12px");
	await page.getByRole("button", { name: "Popup", exact: true }).click();
	await expect(code).toContainText("'popup'");
	await expect(keyword).toHaveText("import");
});

for (const { path, content } of [
	{ path: "/company", content: "body.company-demo" },
	{ path: "/tests", content: ".scenario-card" },
	{ path: "/editor", content: "#code-output .token" },
]) {
	test(`${path} loads nothing from a CDN`, async ({ page }) => {
		const external: string[] = [];
		await page.route("https://**/*", (route) => {
			external.push(route.request().url());
			return route.abort();
		});
		await page.goto(`${consumerOrigin}${path}`);
		await expect(page.locator(content).first()).toBeAttached();
		expect(external).toEqual([]);
	});
}

test("playground labels controls, disables unavailable styles and reflows at mobile width", async ({
	page,
	browserName,
}) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(`${consumerOrigin}/editor`);
	await expect(page.getByLabel("name", { exact: true })).toHaveValue("");
	await expect(page.getByLabel("count", { exact: true })).toHaveValue("0");
	await expect(page.locator(".code-panel")).not.toHaveAttribute("open");
	await expect
		.poll(() => page.evaluate(() => document.documentElement.scrollWidth))
		.toBeLessThanOrEqual(390);
	const popup = page.getByRole("button", { name: "Popup", exact: true });
	await popup.click();
	await expect(popup).toHaveAttribute("aria-pressed", "true");
	await expect(
		page.getByRole("button", { name: "Embedded", exact: true }),
	).toBeDisabled();
	await expect(
		page.getByRole("button", { name: "Modal", exact: true }),
	).toBeDisabled();
	await popup.focus();
	await expect(popup).toBeFocused();
	await page.keyboard.press("Tab");
	// WebKit's native Tab navigation can skip links, depending on the platform.
	// Both destinations must skip the disabled iframe styles.
	const testRoutes = page.getByRole("link", { name: "Test routes" });
	const nextControls =
		browserName === "webkit"
			? testRoutes.or(page.locator(".code-panel > summary"))
			: testRoutes;
	await expect(nextControls.and(page.locator(":focus"))).toHaveCount(1);
	await page.getByRole("button", { name: "Iframe", exact: true }).click();
	await expect(
		page.getByRole("button", { name: "Embedded", exact: true }),
	).toBeEnabled();
	await page.getByLabel("name", { exact: true }).fill("Mobile test");
	await page.locator("#btn-render").click();
	await expect(page.locator("#status-text")).toHaveText("Rendered");
	await expect
		.poll(() => page.evaluate(() => document.documentElement.scrollWidth))
		.toBeLessThanOrEqual(390);
	await page.locator("#btn-close").click();
	await expect(page.locator("iframe")).toHaveCount(0);
});

test("playground shows field errors without changing applied values and permits recovery", async ({
	page,
}) => {
	await page.goto(`${consumerOrigin}/editor`);
	await page.locator("#btn-render").click();
	await expect(page.locator("#status-text")).toHaveText("Rendered");
	const host = await hostFrame(page, hostOrigin);
	const count = page.getByLabel("count", { exact: true });
	await count.fill("");
	await expect(count).toBeFocused();
	await expect(page.locator("#configuration-summary")).toContainText(
		"Draft contains incomplete or invalid values",
	);
	await expect(host.locator("#prop-count")).toHaveText("0");
	await expect(page.locator("#prop-input-1-error")).toBeEmpty();
	await count.fill("0");
	await expect(page.locator("#configuration-summary")).toContainText(
		"Draft matches the running instance",
	);
	await count.fill("");
	await page.getByRole("button", { name: "Apply count", exact: true }).click();
	await expect(count).toHaveAttribute("aria-invalid", "true");
	await expect(page.locator("#prop-input-1-error")).toContainText(
		"Expected a finite number",
	);
	await expect(host.locator("#prop-count")).toHaveText("0");
	await count.fill("7");
	await page.getByRole("button", { name: "Apply count", exact: true }).click();
	await expect(count).toHaveAttribute("aria-invalid", "false");
	await expect(page.locator("#prop-input-1-error")).toBeEmpty();
	await expect(host.locator("#prop-count")).toHaveText("7");
	await expect(page.locator("#running-props")).toContainText("count: 7");
	await page.locator("#btn-close").click();
});

test("long applied values leave the desktop host visible and its controls reachable", async ({
	page,
}) => {
	await page.setViewportSize({ width: 1024, height: 768 });
	await page.goto(`${consumerOrigin}/editor`);
	await page.getByLabel("name", { exact: true }).fill("x".repeat(1000));
	await page.locator("#btn-render").click();
	await expect(page.locator("#status-text")).toHaveText("Rendered");
	await page.locator(".applied-config > summary").click();
	await page.locator(".runtime-actions > summary").click();
	await expect
		.poll(async () => (await page.locator("iframe").boundingBox())?.height ?? 0)
		.toBeGreaterThan(150);
	const host = await hostFrame(page, hostOrigin);
	await host.locator("#btn-greet").click();
	await expect(page.locator("#event-log")).toContainText("Host says: Hello!");
	await page.locator("#btn-close").click();
	await expect(page.locator("iframe")).toHaveCount(0);
});

test("test lab filters routes and stops safely between scenarios", async ({
	page,
}) => {
	test.setTimeout(60_000);
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto(`${consumerOrigin}/tests`);
	await page
		.getByRole("searchbox", { name: "Find a scenario" })
		.fill("timeout");
	await expect(page.locator(".scenario-card:visible")).toHaveCount(1);
	await page
		.getByRole("searchbox", { name: "Find a scenario" })
		.fill("nothing matches this");
	await expect(page.locator("#catalog-empty")).toBeVisible();
	await page.getByRole("searchbox", { name: "Find a scenario" }).fill("");
	await expect(page.locator(".scenario-card:visible")).toHaveCount(18);
	await expect
		.poll(() => page.evaluate(() => document.documentElement.scrollWidth))
		.toBeLessThanOrEqual(390);
	const run = page.getByRole("button", { name: "Run all automatic scenarios" });
	await run.click();
	await page.getByRole("button", { name: "Stop after this scenario" }).click();
	await expect(run).toBeEnabled({ timeout: 45_000 });
	await expect(page.locator("body")).toHaveAttribute(
		"data-test-status",
		"stopped",
	);
	await expect(page.locator("#sandbox-state")).toContainText(
		"Stopped between scenarios",
	);
	await expect(page.locator("#scenario-sandbox")).toBeEmpty();
	await expect(page.locator("iframe")).toHaveCount(0);
	const names = await page.locator(".result-name").allTextContents();
	expect(new Set(names.map((name) => name.split(": ")[0])).size).toBeLessThan(
		17,
	);
	await page.getByRole("button", { name: "Failures only" }).click();
	await expect(page.locator("#results-empty")).toHaveText(
		"No failed assertions in the current results.",
	);
	await page.getByRole("button", { name: "All results" }).click();
	await expect(page.locator(".result.pass").first()).toBeVisible();
});

test("playground test lab completes every automatic scenario and reruns cleanly", async ({
	page,
}) => {
	test.setTimeout(120_000);
	const pageErrors: string[] = [];
	page.on("pageerror", (error) => pageErrors.push(error.message));
	await page.goto(`${consumerOrigin}/tests`);
	const run = page.getByRole("button", { name: "Run all automatic scenarios" });
	await expect(page.locator(".scenario-card")).toHaveCount(18);
	const expectedScenarios = [
		"Lifecycle and re-entry",
		"URL and iframe security",
		"Function bridge",
		"Props and delivery policy",
		"Consumer controls",
		"Nested components",
		"Error transport",
		"Configuration surface",
		"Instances and peers",
		"Host-initiated controls",
		"POST and trust policy",
		"Reliability and isolation",
		"Common actions",
		"Redirect journey",
		"Timeout and recovery",
		"Twenty-instance stress journey",
		"Customer checkout journey",
	];
	let firstNames: string[] | undefined;
	for (let iteration = 0; iteration < 2; iteration += 1) {
		await run.click();
		// Results report intermediate success too; wait for the runner to finish.
		await expect(run).toBeEnabled({ timeout: 90_000 });
		const failures = await page.locator(".result.fail").allTextContents();
		expect(failures).toEqual([]);
		await expect(page.locator(".result.pass")).toHaveCount(69);
		const names = await page.locator(".result-name").allTextContents();
		expect(
			[...new Set(names.map((name) => name.split(": ")[0]))].sort(),
		).toEqual(expectedScenarios.slice().sort());
		if (firstNames) expect(names).toEqual(firstNames);
		else firstNames = names;
		await expect(page.locator(".result.skip .result-name")).toHaveText(
			"POST and trust policy: POST body bootstrap requires a POST-capable host",
		);
		await expect(page.locator(".result.skip .result-detail")).toContainText(
			"Skipped in production",
		);
		await expect(page.locator("body")).toHaveAttribute(
			"data-test-status",
			"passed",
		);
		await expect(page.locator("iframe")).toHaveCount(0);
		await expect(page.locator("#scenario-sandbox")).toBeEmpty();
	}
	expect(pageErrors).toEqual([]);
});

test("playground popup scenario runs from a user click and cleans up", async ({
	page,
}) => {
	const pageErrors: string[] = [];
	page.on("pageerror", (error) => pageErrors.push(error.message));
	await page.goto(`${consumerOrigin}/tests/popup`);
	await expect(page.locator("#scenario-summary")).toHaveText(
		"Click Run scenario to allow the popup",
	);
	await expect(page.locator("#run-scenario")).toBeEnabled();
	expect(page.context().pages()).toHaveLength(1);
	await expect(page.locator("#scenario-results")).toBeEmpty();
	for (let iteration = 0; iteration < 2; iteration += 1) {
		const opened = page.waitForEvent("popup");
		await page.locator("#run-scenario").click();
		const popup = await opened;
		popup.on("pageerror", (error) => pageErrors.push(error.message));
		await expect(page.locator("#run-scenario")).toBeEnabled();
		expect(await page.locator(".result.fail").allTextContents()).toEqual([]);
		await expect(page.locator(".result.pass")).toHaveCount(6);
		await expect(page.locator(".result.skip")).toHaveCount(0);
		await expect(page.locator("body")).toHaveAttribute(
			"data-test-status",
			"passed",
		);
		await expect.poll(() => popup.isClosed()).toBe(true);
		await expect(page.locator("iframe")).toHaveCount(0);
		await expect(page.locator("#scenario-sandbox")).toBeEmpty();
	}
	expect(pageErrors).toEqual([]);
});
