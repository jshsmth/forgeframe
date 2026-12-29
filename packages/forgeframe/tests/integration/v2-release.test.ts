/**
 * Integration tests against the published 2.x release: a v3 window does not
 * start with a v2 one, and each side says what to do.
 *
 * `forgeframe-v2` is an npm alias for the newest `forgeframe` 2.x, installed
 * for these tests only.
 */
import * as v2 from "forgeframe-v2";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as v3 from "@/index";
import { forgeFrameError } from "../forgeframe-error";
import { createIframeIntegrationHarness } from "./helpers";

const URL = "https://host.example.com/widget";

/** Renders `instance` and returns the outcome and the window its host runs in. */
async function openWidget(instance: {
	render(container: HTMLElement): Promise<void>;
}) {
	const harness = createIframeIntegrationHarness();
	const container = document.createElement("div");
	document.body.append(container);
	const outcome = instance.render(container).then(
		() => "rendered",
		(error: unknown) => error,
	);
	harness.attachHostToIframe(await harness.waitForIframe(container));
	const toConsumer = vi.spyOn(harness.consumerWindow, "postMessage");
	return { harness, outcome, toConsumer };
}

describe("a v2 window and a v3 window", () => {
	afterEach(async () => {
		vi.restoreAllMocks();
		await v2.closeAll();
	});

	it("are different majors", () => {
		expect(v2.VERSION).toMatch(/^2\./);
		expect(v2.create).not.toBe(v3.create);
	});

	it("start together with their own major", async () => {
		const tag = "v2-release-2";
		const onSave = vi.fn();
		const { harness, outcome } = await openWidget(
			v2.create({
				tag,
				url: URL,
				props: { onSave: v2.prop.function<(value: string) => void>() },
			})({ onSave }),
		);
		const host = harness.withHostGlobals(() =>
			v2.initHost({
				props: { onSave: v2.prop.function<(value: string) => void>() },
				consumerOrigins: harness.consumerOrigin,
			}),
		);
		await (await host?.ready)?.onSave("saved");
		expect(await outcome).toBe("rendered");
		expect(onSave).toHaveBeenCalledExactlyOnceWith("saved");
		harness.withHostGlobals(() => host?.destroy());
	});

	it("a v3 host refuses a v2 consumer at once, and the consumer times out", async () => {
		const tag = "v2-release-3";
		const { harness, outcome, toConsumer } = await openWidget(
			v2.create({
				tag,
				url: URL,
				initTimeout: 50,
				props: { label: v2.prop.string() },
			})({ label: "secret" }),
		);
		const start = () =>
			v3.initHost({
				props: { label: v3.prop.string() },
				consumerOrigins: harness.consumerOrigin,
			});
		expect(() => harness.withHostGlobals(start)).toThrow(
			forgeFrameError(
				"VERSION_MISMATCH",
				`ForgeFrame host for "${tag}" cannot start: the consumer uses ForgeFrame 2.x (protocol 3). Upgrade the consumer and host to ForgeFrame 3 together.`,
			),
		);
		expect(await outcome).toMatchObject({
			code: "INIT_TIMEOUT",
			message: expect.stringContaining("same ForgeFrame major version"),
		});
		expect(toConsumer).not.toHaveBeenCalled();
	});

	it("a v2 host refuses a v3 consumer at once, and the consumer times out", async () => {
		const tag = "v2-release-4";
		const { harness, outcome, toConsumer } = await openWidget(
			v3.create({
				tag,
				url: URL,
				initTimeout: 50,
				props: { label: v3.prop.string() },
			})({ label: "secret" }),
		);
		const start = () =>
			v2.initHost({
				props: { label: v2.prop.string() },
				consumerOrigins: harness.consumerOrigin,
			});
		let refusal: unknown;
		try {
			harness.withHostGlobals(start);
		} catch (error) {
			refusal = error;
		}
		expect(refusal).toMatchObject({
			code: "VERSION_MISMATCH",
			message: `ForgeFrame host for "${tag}" cannot start: the consumer uses a newer ForgeFrame protocol (protocol 4). Upgrade the host to the consumer's ForgeFrame version.`,
		});
		expect(await outcome).toEqual(
			forgeFrameError("INIT_TIMEOUT", "same ForgeFrame major version"),
		);
		expect(toConsumer).not.toHaveBeenCalled();
	});
});
