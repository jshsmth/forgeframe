import type { Page } from "@playwright/test";

/** Holds every request matching `url` until `release()` is called. */
export async function holdNavigation(page: Page, url: string) {
	let release = () => {};
	const released = new Promise<void>((resolve) => {
		release = resolve;
	});
	let requested = false;
	await page.route(url, async (route) => {
		requested = true;
		await released;
		await route.continue();
	});
	return { release, requested: () => requested };
}
