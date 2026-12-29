/**
 * Callback props across consumer updates: the host keeps calling the previous
 * callback until it acknowledges the next one, and updates send one at a time.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConsumerComponent } from "@/core/consumer";
import { prop } from "@/props/prop";
import { createDeferred } from "@/utils/promise";
import {
	callConsumerCallback,
	HOST_ORIGIN,
	hostSource,
	sentCallbackId,
} from "../consumer-bridge";
import { forgeFrameError } from "../forgeframe-error";

type Consumer = ConsumerComponent<Record<string, unknown>>;

const consumers: Consumer[] = [];

/** Reads the private transport; a renamed field fails to compile here. */
function transportOf(consumer: Consumer): Consumer["transport"] {
	const members: object = consumer;
	return (members as { transport: Consumer["transport"] }).transport;
}

/** Creates a consumer with one callback prop, connected to a host window. */
function createConnectedConsumer(): Consumer {
	const consumer: Consumer = new ConsumerComponent<Record<string, unknown>>(
		{
			tag: "consumer-prop-callbacks",
			url: "https://host.example.com/widget",
			props: { onSubmit: prop.function.unchecked().optional() },
		},
		{ onSubmit: vi.fn() },
	);
	consumers.push(consumer);
	transportOf(consumer).attachHostWindow(window, HOST_ORIGIN);
	return consumer;
}

/** Calls a callback the consumer sent to the host, as the opened host window. */
function callHostCallback(consumer: Consumer, id: string): unknown {
	return callConsumerCallback(transportOf(consumer), id, hostSource(window));
}

afterEach(async () => {
	for (const consumer of consumers.splice(0)) await consumer.close();
});

describe("Consumer callback props across updates", () => {
	it("should keep previous function refs until host props update is sent", async () => {
		const consumer = createConnectedConsumer();

		const sendSpy = vi
			.spyOn(transportOf(consumer).messenger, "send")
			.mockResolvedValue(undefined);

		await consumer.updateProps({ onSubmit: () => "previous" });
		const previousRefId = sentCallbackId(sendSpy, 0, "onSubmit");

		sendSpy.mockImplementationOnce(async () => {
			// The host may still call the previous callback until it acknowledges.
			await expect(callHostCallback(consumer, previousRefId)).resolves.toBe(
				"previous",
			);
			return undefined;
		});

		await expect(
			consumer.updateProps({ onSubmit: () => "next" }),
		).resolves.toBeUndefined();
		await expect(callHostCallback(consumer, previousRefId)).rejects.toThrow(
			forgeFrameError("CLOSED", "not found"),
		);
		await expect(
			callHostCallback(consumer, sentCallbackId(sendSpy, 1, "onSubmit")),
		).resolves.toBe("next");
	});

	it("should serialize concurrent prop updates to avoid batch ref races", async () => {
		const consumer = createConnectedConsumer();

		const firstSend = createDeferred<void>();
		const secondSend = createDeferred<void>();

		const sendSpy = vi
			.spyOn(transportOf(consumer).messenger, "send")
			.mockImplementation(async () => {
				return sendSpy.mock.calls.length === 1
					? firstSend.promise
					: secondSend.promise;
			});

		const firstUpdate = consumer.updateProps({ onSubmit: () => "first" });
		const secondUpdate = consumer.updateProps({ onSubmit: () => "second" });

		await Promise.resolve();
		expect(sendSpy).toHaveBeenCalledTimes(1);

		firstSend.resolve();
		await firstUpdate;

		await Promise.resolve();
		expect(sendSpy).toHaveBeenCalledTimes(2);

		secondSend.resolve();

		await expect(secondUpdate).resolves.toBeUndefined();
		await expect(
			callHostCallback(consumer, sentCallbackId(sendSpy, 0, "onSubmit")),
		).rejects.toThrow(forgeFrameError("CLOSED", "not found"));
		await expect(
			callHostCallback(consumer, sentCallbackId(sendSpy, 1, "onSubmit")),
		).resolves.toBe("second");
	});
});
