/** Which part of the general cases to run: every nth edge case, and random ones. */
export interface Share {
	every: number;
	seeds: number;
}
export function compareInPage(
	base: object,
	next: object,
	otherSite: Window,
	share: Share,
): Promise<{
	stats: Record<string, number>;
	/** How many cases used values that only a document has. */
	domCount: number;
	failures: { case: string; op: string; base: string; next: string }[];
}>;
