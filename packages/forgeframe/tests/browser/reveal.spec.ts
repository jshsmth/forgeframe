import { createServer } from "node:http";
import { expect, type Page, test } from "@playwright/test";
import { buildLibrary } from "./library-build";
import { closeServers, listen } from "./servers";

/**
 * How an iframe appears once its loading content is removed, read as the
 * computed opacity on each animation frame. jsdom has no transitions or layout.
 */

/** Longer than the default, so the browser draws enough frames to judge. */
const FADE_MS = 150;

const NONCE = "loader-nonce";

let consumerOrigin: string;
let hostOrigin: string;
let protectedOrigin: string;
let silentOrigin: string;

test.beforeAll(async () => {
	const library = await buildLibrary();
	const serve = (html: string, csp?: string) =>
		listen(
			createServer((req, res) => {
				const script = library.get(req.url ?? "/");
				res.setHeader("Content-Type", script ? "text/javascript" : "text/html");
				if (csp) res.setHeader("Content-Security-Policy", csp);
				res.end(script ?? html);
			}),
		);
	consumerOrigin = await serve('<!doctype html><div id="mount"></div>');
	protectedOrigin = await serve(
		'<!doctype html><div id="mount"></div>',
		`style-src 'nonce-${NONCE}'; script-src 'self' 'unsafe-eval'`,
	);
	silentOrigin = await serve("<!doctype html><p>No host starts here</p>");
	hostOrigin = await serve(`<!doctype html><script type="module">
		import {initHost} from "/library.js";
		await initHost({props:{}, consumerOrigins:"*"}).ready;
		</script>`);
});

test.afterAll(closeServers);

interface RevealOptions {
	loading: "eager" | "lazy";
	/** Call `show()` as soon as the iframe is attached. */
	showWhileLoading?: boolean;
	/** CSS the consumer page applies. */
	pageStyle?: string;
	/** The component's `fadeDuration`. */
	fadeDuration?: number;
}

interface Reveal {
	/**
	 * Opacity on each frame after the loader's removal, `at` ms after it, without
	 * the last frame of the fade.
	 */
	samples: { at: number; opacity: number }[];
	/** Lowest opacity on any frame between `show()` and the end of sampling. */
	lowestSinceShow: number;
}

/** Renders once and samples the iframe until after `render()` resolves. */
async function sampleReveal(
	page: Page,
	options: RevealOptions,
): Promise<Reveal> {
	await page.goto(consumerOrigin);
	return page.evaluate(
		async ({
			hostOrigin,
			loading,
			showWhileLoading,
			pageStyle,
			fadeDuration,
		}) => {
			const style = document.createElement("style");
			style.textContent = pageStyle ?? "";
			document.head.append(style);
			const mount = document.querySelector("#mount");
			if (!mount) throw new Error("Missing mount");

			const libraryUrl = "/library.js";
			const { create } = await import(libraryUrl);
			let loader: HTMLElement | undefined;
			const instance = create({
				tag: "browser-reveal",
				url: hostOrigin,
				initTimeout: 10_000,
				dimensions: { width: 320, height: 180 },
				fadeDuration,
				attributes: { loading },
				prerenderTemplate: ({ doc }: { doc: Document }) => {
					loader = doc.createElement("p");
					loader.textContent = "Loading";
					return loader;
				},
				props: {},
			})();

			const samples: { at: number; opacity: number }[] = [];
			let lowestSinceShow = 1;
			let shown = false;
			let removedAt: number | undefined;
			let lastFading: (typeof samples)[number] | undefined;
			let sampling = true;
			// Mutation callbacks run before the next frame, so no frame is missed.
			new MutationObserver(() => {
				const iframe = mount.querySelector("iframe");
				if (showWhileLoading && iframe && !shown) {
					shown = true;
					void instance.show();
				}
				if (iframe && loader && !loader.isConnected)
					removedAt ??= performance.now();
			}).observe(mount, { childList: true, subtree: true });
			const sample = () => {
				const iframe = mount.querySelector("iframe");
				if (iframe) {
					const opacity = Number(getComputedStyle(iframe).opacity);
					if (shown) lowestSinceShow = Math.min(lowestSinceShow, opacity);
					if (removedAt !== undefined) {
						const taken = { at: performance.now() - removedAt, opacity };
						samples.push(taken);
						if (iframe.getAnimations().length > 0) lastFading = taken;
					}
				}
				if (sampling) requestAnimationFrame(sample);
			};
			requestAnimationFrame(sample);

			await instance.render("#mount");
			await new Promise((resolve) => setTimeout(resolve, 50));
			// A busy machine can draw nothing in that time.
			for (let frame = 0; frame < 2; frame++)
				await new Promise(requestAnimationFrame);
			sampling = false;
			await instance.close();
			if (showWhileLoading && !shown) throw new Error("show() was not called");
			// On the last frame of a transition, WebKit can report an early value
			// again, on any page. That frame is left out by its place, never by its
			// opacity, so a wrong opacity on any other frame still counts.
			return {
				samples: samples.filter((taken) => taken !== lastFading),
				lowestSinceShow,
			};
		},
		{ hostOrigin, fadeDuration: FADE_MS, ...options },
	);
}

/**
 * A reveal the browser drew often enough to judge. A busy machine can skip most
 * frames of a short fade. Only sample times decide this, never opacity, so
 * sampling again cannot hide a wrong reveal.
 */
async function drawnReveal(
	page: Page,
	options: RevealOptions,
): Promise<Reveal> {
	for (let attempt = 0; attempt < 10; attempt++) {
		const reveal = await sampleReveal(page, options);
		const duringFade = reveal.samples.filter(({ at }) => at < FADE_MS);
		if (duringFade.length >= 4 && (duringFade[0]?.at ?? FADE_MS) < 50)
			return reveal;
	}
	throw new Error("The browser never drew enough frames during a fade");
}

for (const { name, options } of [
	{ name: "a lazy iframe", options: { loading: "lazy" } },
	{ name: "an eager iframe", options: { loading: "eager" } },
	{
		name: "a lazy iframe on a page that styles iframe transitions",
		options: {
			loading: "lazy",
			pageStyle: "iframe { transition: opacity 1s }",
		},
	},
] satisfies { name: string; options: RevealOptions }[]) {
	test(`${name} fades in after the loader is removed`, async ({ page }) => {
		const { samples } = await drawnReveal(page, options);
		const opacities = samples.map(({ opacity }) => opacity);
		const trace = opacities.map((value) => value.toFixed(2)).join(" ");

		expect(opacities[0], trace).toBeLessThan(0.25);
		expect(
			new Set(opacities.filter((value) => value > 0.01 && value < 0.99)).size,
			trace,
		).toBeGreaterThanOrEqual(2);
		expect(opacities, trace).toEqual([...opacities].sort((a, b) => a - b));
		expect(opacities.at(-1), trace).toBe(1);
	});
}

for (const loading of ["lazy", "eager"] as const) {
	test(`show while loading keeps the ${loading} iframe opaque when the loader is removed`, async ({
		page,
	}) => {
		const { samples, lowestSinceShow } = await drawnReveal(page, {
			loading,
			showWhileLoading: true,
		});
		expect(lowestSinceShow).toBe(1);
		expect(samples.every(({ opacity }) => opacity === 1)).toBe(true);
	});
}

for (const loading of ["lazy", "eager"] as const) {
	test(`fadeDuration: 0 reveals the ${loading} iframe at once`, async ({
		page,
	}) => {
		const { samples } = await sampleReveal(page, { loading, fadeDuration: 0 });
		expect(samples.length).toBeGreaterThan(0);
		expect(samples.slice(1).every(({ opacity }) => opacity === 1)).toBe(true);
	});
}

for (const place of ["the page", "a shadow root"]) {
	test(`the default loader spins in ${place} under a nonce CSP and leaves nothing behind`, async ({
		page,
	}) => {
		await page.goto(protectedOrigin);
		const result = await page.evaluate(
			async ({ url, nonce, inShadow }) => {
				const libraryUrl = "/library.js";
				const { create } = await import(libraryUrl);
				const outer = document.querySelector("#mount");
				const mount = document.createElement("div");
				const root = inShadow ? outer?.attachShadow({ mode: "open" }) : outer;
				root?.append(mount);
				const instance = create({
					tag: "browser-loader",
					url,
					cspNonce: nonce,
				})();
				const outcome = instance.render(mount).then(
					() => "rendered",
					(error: { code: string }) => error.code,
				);
				await new Promise(requestAnimationFrame);
				await new Promise(requestAnimationFrame);
				const animations = [...mount.querySelectorAll("div")].flatMap((part) =>
					part.getAnimations(),
				);
				const spinning = animations.map((animation) => ({
					name: (animation as CSSAnimation).animationName,
					state: animation.playState,
				}));
				await instance.close();
				return {
					spinning,
					outcome: await outcome,
					left: root?.querySelectorAll("*").length,
				};
			},
			{ url: silentOrigin, nonce: NONCE, inShadow: place === "a shadow root" },
		);
		expect(result).toEqual({
			spinning: [{ name: "forgeframe-spin", state: "running" }],
			outcome: "CANCELLED",
			left: 1,
		});
	});
}
