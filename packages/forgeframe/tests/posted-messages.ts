import { expect, vi } from "vitest";
import {
	createRequestMessage,
	serializeMessage,
} from "@/communication/protocol";
import { createFrameWindow } from "./frame-window";

let dispatchedRequestCount = 0;

/** A real window that records the messages posted to it instead of delivering them. */
export function createRecordingWindow(): Window {
	const recording = createFrameWindow();
	vi.spyOn(recording, "postMessage").mockImplementation(() => {});
	return recording;
}

/** Dispatches a ForgeFrame request to `targetWindow`, sent by `sourceWindow` at `origin`. */
export function dispatchRequest(
	name: string,
	sourceWindow: Window,
	{
		origin,
		data = {},
		targetWindow = window,
		claimedUid = `sender-${dispatchedRequestCount + 1}`,
		claimedDomain = origin,
	}: {
		origin: string;
		data?: unknown;
		targetWindow?: Window & typeof globalThis;
		claimedUid?: string;
		claimedDomain?: string;
	},
): void {
	dispatchedRequestCount += 1;
	const request = createRequestMessage(
		`req-${dispatchedRequestCount}`,
		name,
		data,
		{ uid: claimedUid, domain: claimedDomain },
	);
	targetWindow.dispatchEvent(
		new targetWindow.MessageEvent("message", {
			data: serializeMessage(request),
			source: sourceWindow,
			origin,
		}),
	);
}

/** Decodes the messages posted to a recording window, oldest first. */
function readPostedMessages(
	win: Window,
): { id: string; data: unknown; error?: { code?: string } }[] {
	return vi
		.mocked(win.postMessage)
		.mock.calls.map(([message]) =>
			JSON.parse(String(message).slice("forgeframe:".length)),
		);
}

/**
 * Waits until `sourceWindow` receives the reply to the last dispatched
 * request, so its handler has finished and a negative assertion that follows
 * cannot pass only because the handler has not run yet. Polls microtasks
 * rather than timers, so tests that fake timers do not advance their clock.
 */
export async function waitForReply(sourceWindow: Window): Promise<void> {
	const requestId = `req-${dispatchedRequestCount}`;
	const replied = () =>
		readPostedMessages(sourceWindow).some(({ id }) => id === requestId);
	for (let tick = 0; tick < 100 && !replied(); tick++) await Promise.resolve();
	expect(replied()).toBe(true);
}

/** The error code of the last message posted to a recording window. */
export function readResponseCode(sourceWindow: Window): unknown {
	return readPostedMessages(sourceWindow).at(-1)?.error?.code;
}

/** The `data` of the last message posted to a recording window. */
export function readResponseData(sourceWindow: Window): unknown {
	return readPostedMessages(sourceWindow).at(-1)?.data;
}
