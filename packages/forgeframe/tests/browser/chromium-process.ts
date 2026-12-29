import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";

/**
 * Chromium without Playwright's page defaults. Playwright keeps every page
 * visible and focused and turns off timer throttling and the back/forward
 * cache, so a page it controls is never really in the background.
 */
export interface ChromiumProcess {
	/** Opens a tab that no debugger is attached to, which prerendering needs. */
	openUnattached(url: string): Promise<void>;
	/** Opens a blank tab in front and attaches to it. */
	openTab(): Promise<ChromiumTab>;
	/** Closes the first tab or popup whose URL starts with `url`, as a user would. */
	closeWindow(url: string): Promise<void>;
	close(): Promise<void>;
}

export interface ChromiumTab {
	goto(url: string): Promise<void>;
	/** Runs a self-contained function in the page and returns its JSON value. */
	evaluate<Result>(run: () => Result | Promise<Result>): Promise<Result>;
	evaluate<Arg, Result>(
		run: (arg: Arg) => Result | Promise<Result>,
		arg: Arg,
	): Promise<Result>;
	/** Brings the tab to the front, which hides the one that was there. */
	activate(): Promise<void>;
	/** Suspends the page or lets it continue, as the browser does with a tab. */
	setFrozen(frozen: boolean): Promise<void>;
}

type Params = Record<string, unknown>;

/** One DevTools connection to the browser; sessions share it. */
interface Connection {
	send<Result>(
		method: string,
		params?: Params,
		sessionId?: string,
	): Promise<Result>;
	/** Resolves at the session's next `method` event. */
	once(method: string, sessionId: string): Promise<void>;
}

async function connect(url: string): Promise<Connection> {
	const socket = new WebSocket(url);
	const pending = new Map<
		number,
		{ resolve: (value: never) => void; reject: (error: Error) => void }
	>();
	const waiting: { key: string; resolve: () => void }[] = [];
	let lastId = 0;
	socket.addEventListener("message", (event) => {
		const message = JSON.parse(String(event.data));
		const request = pending.get(message.id);
		if (request) {
			pending.delete(message.id);
			if (message.error) request.reject(new Error(message.error.message));
			else request.resolve(message.result as never);
			return;
		}
		const key = `${message.sessionId} ${message.method}`;
		for (const [index, entry] of [...waiting.entries()].reverse())
			if (entry.key === key) {
				waiting.splice(index, 1);
				entry.resolve();
			}
	});
	await new Promise<void>((resolve, reject) => {
		socket.addEventListener("open", () => resolve());
		socket.addEventListener("error", () =>
			reject(new Error("Cannot connect to Chromium")),
		);
	});
	return {
		send: (method, params = {}, sessionId) =>
			new Promise((resolve, reject) => {
				lastId += 1;
				pending.set(lastId, { resolve, reject });
				socket.send(JSON.stringify({ id: lastId, method, params, sessionId }));
			}),
		once: (method, sessionId) =>
			new Promise((resolve) => {
				waiting.push({ key: `${sessionId} ${method}`, resolve });
			}),
	};
}

/** The DevTools address Chromium prints once it is ready. */
function readDebuggerUrl(browser: ChildProcess): Promise<string> {
	return new Promise((resolve, reject) => {
		let output = "";
		browser.stderr?.on("data", (chunk) => {
			output += chunk;
			const url = /ws:\/\/\S+/.exec(output)?.[0];
			if (url) resolve(url);
		});
		browser.once("error", reject);
		browser.once("exit", () =>
			reject(new Error(`Chromium did not start: ${output}`)),
		);
	});
}

async function attach(
	connection: Connection,
	targetId: string,
): Promise<ChromiumTab> {
	const { sessionId } = await connection.send<{ sessionId: string }>(
		"Target.attachToTarget",
		{ targetId, flatten: true },
	);
	await connection.send("Page.enable", {}, sessionId);
	return {
		async goto(url) {
			const loaded = connection.once("Page.loadEventFired", sessionId);
			await connection.send("Page.navigate", { url }, sessionId);
			await loaded;
		},
		async evaluate(run: unknown, arg?: unknown) {
			const response = await connection.send<{
				result: { value: never };
				exceptionDetails?: {
					text: string;
					exception?: { description?: string };
				};
			}>(
				"Runtime.evaluate",
				{
					expression: `(${run})(${JSON.stringify(arg) ?? ""})`,
					awaitPromise: true,
					returnByValue: true,
					userGesture: true,
				},
				sessionId,
			);
			const { exceptionDetails } = response;
			if (exceptionDetails)
				throw new Error(
					exceptionDetails.exception?.description ?? exceptionDetails.text,
				);
			return response.result.value;
		},
		activate: () => connection.send("Target.activateTarget", { targetId }),
		setFrozen: (frozen) =>
			connection.send(
				"Page.setWebLifecycleState",
				{ state: frozen ? "frozen" : "active" },
				sessionId,
			),
	};
}

/** Starts a headless Chromium with its own empty profile. */
export async function startChromium(): Promise<ChromiumProcess> {
	const profile = await mkdtemp(join(tmpdir(), "forgeframe-chromium-"));
	const browser = spawn(
		chromium.executablePath(),
		[
			"--headless=new",
			"--no-sandbox",
			"--no-first-run",
			"--disable-gpu",
			"--disable-background-networking",
			"--disable-component-update",
			"--disable-sync",
			"--remote-debugging-port=0",
			`--user-data-dir=${profile}`,
			"about:blank",
		],
		{ stdio: ["ignore", "ignore", "pipe"] },
	);
	const connection = await connect(await readDebuggerUrl(browser));
	const open = async (url: string) =>
		(
			await connection.send<{ targetId: string }>("Target.createTarget", {
				url,
			})
		).targetId;
	return {
		async openUnattached(url) {
			await open(url);
		},
		openTab: async () => attach(connection, await open("about:blank")),
		async closeWindow(url) {
			const { targetInfos } = await connection.send<{
				targetInfos: { targetId: string; type: string; url: string }[];
			}>("Target.getTargets");
			const target = targetInfos.find(
				(info) => info.type === "page" && info.url.startsWith(url),
			);
			if (!target) throw new Error(`No window shows ${url}`);
			await connection.send("Target.closeTarget", {
				targetId: target.targetId,
			});
		},
		async close() {
			const exited = new Promise((resolve) => browser.once("exit", resolve));
			await connection.send("Browser.close").catch(() => undefined);
			await exited;
			// Helper processes can still write to the profile for a moment.
			await rm(profile, { recursive: true, force: true, maxRetries: 10 });
		},
	};
}
