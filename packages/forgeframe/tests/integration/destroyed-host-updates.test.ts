import { describe, expect, it, vi } from "vitest";
import { MESSAGE_NAME } from "@/constants";
import { create, prop } from "@/index";
import { forgeFrameError } from "../forgeframe-error";
import { createIframeIntegrationHarness } from "./helpers";

const definitions = { count: prop.number() };

async function renderCounter(hostDefinitions = definitions) {
	const harness = createIframeIntegrationHarness();
	const instance = create({
		tag: "destroyed-host-updates",
		url: "https://host.example.com/widget",
		props: definitions,
	})({ count: 0 });
	const { host } = await harness.renderHost(instance, hostDefinitions);
	const restart = () => {
		harness.withHostGlobals(() => host.destroy());
		const next = harness.bootstrapHost(definitions);
		if (!next) throw new Error("Expected host reinitialization");
		return next;
	};
	return { harness, instance, host, restart };
}

describe("Prop updates after the host is destroyed", () => {
	it("commits updates without posting them and gives the next session the latest", async () => {
		const { harness, instance, host } = await renderCounter();
		const emitted: number[] = [];
		instance.event.on("props", ({ count }) => {
			emitted.push(count);
		});
		harness.withHostGlobals(() => host.destroy());
		await harness.flushMessages();
		const post = vi.spyOn(harness.hostWindow, "postMessage");
		await Promise.all([
			instance.updateProps({ count: 1 }),
			instance.updateProps({ count: 2 }),
		]);
		expect(post).not.toHaveBeenCalled();
		expect(emitted).toEqual([1, 2]);
		const next = harness.bootstrapHost(definitions);
		await expect(next?.ready).resolves.toEqual({ count: 2 });
		await instance.updateProps({ count: 3 });
		expect((await next?.ready)?.count).toBe(3);
	});

	it("still reports an update the host rejected while destroying itself", async () => {
		const { harness, instance, host } = await renderCounter({
			count: prop.number().max(10),
		});
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		host.on("error", () => harness.withHostGlobals(() => host.destroy()));
		await expect(instance.updateProps({ count: 11 })).rejects.toThrow(
			forgeFrameError("VALIDATION", "Number must be <= 10"),
		);
	});

	it("delivers every update when the host restarts before reading a posted one", async () => {
		const { instance, restart } = await renderCounter();
		const updates = [1, 2, 3].map((count) => instance.updateProps({ count }));
		const next = restart();
		await Promise.all(updates);
		const props = await next.ready;
		await vi.waitFor(() => expect(props.count).toBe(3));
	});

	it("ignores a teardown notice from another window", async () => {
		const { harness, instance, restart } = await renderCounter();
		const notices: string[] = [];
		harness.consumerWindow.addEventListener("message", ({ data }) => {
			const notice = String(data);
			if (notice.includes(MESSAGE_NAME.TEARDOWN)) notices.push(notice);
		});
		const props = await restart().ready;
		// The new session's INIT also resumes delivery, so forge the notice after it.
		await harness.flushMessages();
		expect(notices).toHaveLength(1);
		const frame = harness.consumerWindow.document.createElement("iframe");
		harness.consumerWindow.document.body.append(frame);
		harness.consumerWindow.dispatchEvent(
			new harness.consumerWindow.MessageEvent("message", {
				data: notices.join(),
				origin: "https://host.example.com",
				source: frame.contentWindow,
			}),
		);
		await harness.flushMessages();
		await instance.updateProps({ count: 4 });
		expect(props.count).toBe(4);
	});
});
