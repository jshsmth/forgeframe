import type { watchContentSize } from "../../src/core/host/auto-resize";

export interface Scenario {
	name: string;
}

/** What a scenario led to. Each entry starts with its time. */
export interface Digest {
	/** What it did after it was stopped. */
	late: string[];
	/** At how many moments the page was measured. */
	measured: number;
	entries: string[];
}

export const SCENARIOS: Scenario[];

/** @param install - Puts the globals in place and returns `watchContentSize` */
export function replay(
	scenario: Scenario,
	install: (globals: Record<string, unknown>) => typeof watchContentSize,
): Digest;
