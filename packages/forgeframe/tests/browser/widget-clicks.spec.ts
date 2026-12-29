import {
	type BrowserContext,
	expect,
	type Frame,
	type Page,
	test,
} from "@playwright/test";
import { closeServers } from "./servers";
import { hostPage, startWidgetServers } from "./widget-fixture";

/**
 * What a click inside an iframe widget can do: download a file, ask for
 * confirmation, take the visitor to another page, or have the page around it
 * open a window.
 */

test.use({
	// Recording a trace runs scripts in the page, which count as clicks there.
	trace: "off",
	// Firefox opens a window only for a click then, as it does for visitors.
	launchOptions: {
		firefoxUserPrefs: { "dom.disable_open_during_load": true },
	},
});

const DEFAULT_SANDBOX =
	"allow-scripts allow-same-origin allow-forms allow-popups";

let consumerOrigin: string;
let hostOrigin: string;
/** Files the host was asked for. */
let requested = 0;

test.beforeAll(async () => {
	// The page renders on its own: Playwright's `evaluate` counts as a click. It
	// reports through the console for the same reason.
	({ consumerOrigin, hostOrigin } = await startWidgetServers(
		`<!doctype html><div id="mount"></div><script type="module">
			import {create, prop} from "/library.js";
			const search = new URLSearchParams(location.search);
			const Widget = create({
				tag: "clicked-widget",
				url: search.get("host"),
				dimensions: {width: 320, height: 200},
				...(search.has("sandbox") && {sandbox: search.get("sandbox")}),
				props: {onOpen: prop.function({args:[]})},
			});
			await Widget({onOpen() {
				const clicked = navigator.userActivation.isActive;
				const opened = window.open("about:blank", "", "width=300,height=300");
				console.log("result " + JSON.stringify({clicked, opened: Boolean(opened)}));
				opened?.close();
			}}).render("#mount");
			console.log("rendered");
		</script>`,
		{
			"/": (_req, res) => {
				res.end(
					hostPage(`<a id="file" href="/file">Invoice</a>
					<a id="top" target="_top" href="/bank">Pay at your bank</a>
					<a id="tab" target="_blank" href="/tab">Documents</a>
					<button id="confirm">Delete</button>
					<button id="open">Open</button>
					<script type="module">
						import {initHost} from "/library.js";
						const props = await initHost({props: "unchecked", consumerOrigins: "*"}).ready;
						const search = new URLSearchParams(location.search);
						const open = () =>
							setTimeout(() => props.onOpen(), Number(search.get("wait")));
						if (search.has("unasked")) open();
						document.querySelector("#open").onclick = open;
						document.querySelector("#confirm").onclick = ({target}) => {
							target.dataset.answer = confirm("Delete?");
						};
					</script>`),
				);
			},
			"/bank": (_req, res) => {
				res.end("<!doctype html><title>Bank</title>");
			},
			"/tab": (_req, res) => {
				res.end('<!doctype html><a id="file" href="/file">Invoice</a>');
			},
			"/file": (_req, res) => {
				requested++;
				res.setHeader("Content-Type", "application/pdf");
				res.setHeader("Content-Disposition", "attachment; filename=a.pdf");
				res.end("%PDF-1.4");
			},
		},
	));
});

test.afterAll(closeServers);

async function openWidget(
	page: Page,
	options: { sandbox?: string; hostSearch?: string } = {},
): Promise<Frame> {
	const search = new URLSearchParams({
		host: `${hostOrigin}/${options.hostSearch ?? ""}`,
		...(options.sandbox && { sandbox: options.sandbox }),
	});
	const rendered = page.waitForEvent("console", {
		predicate: (message) => message.text() === "rendered",
	});
	await page.goto(`${consumerOrigin}/?${search}`);
	await rendered;
	const widget = page.frames().find((frame) => frame.parentFrame());
	if (!widget) throw new Error("The page has no widget");
	return widget;
}

/** Clicks a download link and tells whether the browser saved the file. */
async function downloads(context: BrowserContext, where: Frame | Page) {
	let saved = 0;
	const count = () => {
		saved++;
	};
	for (const page of context.pages()) page.on("download", count);
	const before = requested;
	await where.locator("#file").click();
	await expect.poll(() => saved + requested - before).toBeGreaterThan(0);
	return () => saved > 0;
}

const clicks: ReadonlyArray<{
	name: string;
	token: string;
	/** Clicks, and returns a check of whether it had its effect. */
	click(page: Page, widget: Frame): Promise<() => boolean | Promise<boolean>>;
}> = [
	{
		name: "downloads a file",
		token: "allow-downloads",
		click: (page, widget) => downloads(page.context(), widget),
	},
	{
		name: "asks for confirmation",
		token: "allow-modals",
		click: async (page, widget) => {
			page.on("dialog", (dialog) => dialog.accept());
			await widget.locator("#confirm").click();
			const answer = await widget
				.locator("#confirm[data-answer]")
				.getAttribute("data-answer");
			return () => answer === "true";
		},
	},
	{
		name: "takes the visitor to another page",
		token: "allow-top-navigation-by-user-activation",
		click: async (page, widget) => {
			await widget.locator("#top").click();
			return () => page.url() === `${hostOrigin}/bank`;
		},
	},
	{
		name: "opens a tab that downloads a file",
		token: "allow-popups-to-escape-sandbox allow-downloads",
		click: async (page, widget) => {
			const opened = page.waitForEvent("popup");
			await widget.locator("#tab").click();
			const tab = await opened;
			await tab.waitForLoadState();
			return downloads(page.context(), tab);
		},
	},
];

for (const { name, token, click } of clicks) {
	test(`a click in a widget ${name} only with its sandbox token`, async ({
		page,
	}) => {
		const allowed = await openWidget(page, {
			sandbox: `${DEFAULT_SANDBOX} ${token}`,
		});
		const worked = await click(page, allowed);
		await expect.poll(worked).toBe(true);

		const other = await page.context().newPage();
		const restricted = await openWidget(other);
		const blocked = await click(other, restricted);
		// The widget works on after the click that did nothing.
		const answered = other.waitForEvent("console", {
			predicate: (message) => message.text().startsWith("result "),
		});
		await restricted.locator("#open").click();
		await answered;
		expect(await blocked()).toBe(false);
	});
}

/** What the page's callback found: a click still in force, and a window. */
async function openFromCallback(page: Page, hostSearch: string, click = true) {
	const result = page.waitForEvent("console", {
		predicate: (message) => message.text().startsWith("result "),
	});
	const widget = await openWidget(page, { hostSearch });
	if (click) await widget.locator("#open").click();
	return JSON.parse((await result).text().slice("result ".length));
}

for (const wait of [0, 700]) {
	test(`a click in a widget lets the page open a window ${wait} ms later`, async ({
		page,
	}) => {
		expect(await openFromCallback(page, `?wait=${wait}`)).toEqual({
			clicked: true,
			opened: true,
		});
	});
}

test("without a click the page's callback has no click to use", async ({
	page,
	browserName,
}) => {
	const result = await openFromCallback(page, "?wait=0&unasked", false);
	expect(result.clicked).toBe(false);
	// Only Firefox blocks windows in this setup, so only there is the result
	// above also proof that the window opened because of the click.
	if (browserName === "firefox") expect(result.opened).toBe(false);
});
