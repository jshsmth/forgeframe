/**
 * Integration tests for the version and features two windows exchange in
 * BOOTSTRAP, including a later 3.x release that sends more than this one knows.
 */
import { describe, expect, it, vi } from "vitest";
import { deserializeMessage, serializeMessage } from "@/communication/protocol";
import { supportsFeature } from "@/communication/release";
import type { Message } from "@/communication/types";
import { getHost } from "@/core/host/bootstrap";
import { create, prop, VERSION } from "@/index";
import { requireValue } from "../require-value";
import { createIframeIntegrationHarness } from "./helpers";

const definitions = {
	label: prop.string(),
	onPick: prop.function({ args: [prop.string()], returns: prop.string() }),
};

/** Rewrites a window's incoming handshake data, as if a later release sent it. */
function receiveFrom315(win: Window, onHandshake: (data: unknown) => void) {
	const post = win.postMessage.bind(win) as (
		data: unknown,
		origin: string,
	) => void;
	vi.spyOn(win, "postMessage").mockImplementation(((
		data: unknown,
		origin: string,
	) => {
		const message = deserializeMessage(data);
		const fields = Object(message?.data) as Record<string, unknown>;
		if (!message || !("features" in fields)) return post(data, origin);
		onHandshake({ ...fields });
		const edited: Message = {
			...message,
			data: {
				...fields,
				version: "3.15.0",
				features: ["streams", ...(fields.features as string[])],
				compression: { level: 3 },
			},
		};
		post(serializeMessage(edited), origin);
	}) as typeof win.postMessage);
}

describe("release handshake", () => {
	it("works with a later 3.x release that sends an extra field and an unknown feature", async () => {
		const harness = createIframeIntegrationHarness();
		const sent: unknown[] = [];
		receiveFrom315(harness.hostWindow, (data) => sent.push(data));
		receiveFrom315(harness.consumerWindow, (data) => sent.push(data));
		const instance = create({
			tag: "release-later-minor",
			url: "https://host.example.com/widget",
			props: definitions,
		})({ label: "first", onPick: (choice) => `picked ${choice}` });
		const { hostProps } = await harness.renderHost(instance, definitions);

		expect(sent).toEqual([
			{ sessionId: expect.any(String), version: VERSION, features: [] },
			{ props: expect.any(Object), version: VERSION, features: [] },
		]);
		await expect(hostProps.onPick("card")).resolves.toBe("picked card");
		await instance.updateProps({ label: "second" });
		expect(hostProps.label).toBe("second");

		const release = requireValue(getHost()).transport.consumerRelease;
		expect(release.version).toBe("3.15.0");
		expect(supportsFeature(release, "streams")).toBe(true);
	});
});
