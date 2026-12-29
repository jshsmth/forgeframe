/**
 * Branch coverage tests for `@/core/host` internals.
 *
 * Covers INIT timing branches, init failure reporting, and environment guard paths.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { FunctionBridge } from "@/communication/bridge";
import { Messenger } from "@/communication/messenger";
import { MESSAGE_NAME } from "@/constants";
import { getHost, initHost } from "@/core/host/bootstrap";
import * as hostSecurity from "@/core/host/security";
import { ForgeFrameError } from "@/errors";
import { createDeferred } from "@/utils/promise";
import { buildWindowName } from "@/window/name-payload";
import { forgeFrameError } from "../forgeframe-error";
import { createHost, createPayload } from "../host-fixtures";
import { requireValue } from "../require-value";

const originalWindowName = window.name;

afterEach(() => {
	getHost()?.destroy();
	window.name = originalWindowName;
});

describe("Host branch coverage and edge paths", () => {
	const teardownFailure = new Error("consumer window went away");
	it.each([
		{
			// Without the destroyed check, the invalid response would reject
			// with VALIDATION instead.
			outcome: "resolves",
			settle: (response: ReturnType<typeof createDeferred<unknown>>) =>
				response.resolve({ invalid: true }),
			error: forgeFrameError(
				"CLOSED",
				"Host destroyed before bootstrap completed",
			),
		},
		{
			// Without the destroyed check, the failure would be wrapped as
			// VALIDATION and posted to the consumer as an init failure.
			outcome: "rejects",
			settle: (response: ReturnType<typeof createDeferred<unknown>>) =>
				response.reject(teardownFailure),
			error: teardownFailure,
		},
	])(
		"rejects ready unchanged and sends nothing more when the host is destroyed before BOOTSTRAP $outcome",
		async ({ settle, error }) => {
			window.name = buildWindowName(createPayload());
			const response = createDeferred<unknown>();
			const send = vi
				.spyOn(Messenger.prototype, "send")
				.mockReturnValueOnce(response.promise as Promise<never>);
			vi.spyOn(hostSecurity, "resolveConsumerWindow").mockReturnValue(window);
			const host = requireValue(
				initHost({ consumerOrigins: window.location.origin }),
			);
			const ready = host.ready.catch((caught: unknown) => caught);

			host.destroy();
			settle(response);

			expect(await ready).toEqual(error);
			// No INIT and no init failure follow the BOOTSTRAP request.
			expect(send).toHaveBeenCalledOnce();
		},
	);

	it.each([
		{ autoInit: true, failure: "an invalid response" },
		{ autoInit: false, failure: "an invalid response" },
		{ autoInit: true, failure: "a failed request" },
		{ autoInit: false, failure: "a failed request" },
	] as const)(
		"reports a bootstrap with $failure once on the error event (autoInit: $autoInit)",
		async ({ autoInit, failure }) => {
			window.name = buildWindowName(createPayload());
			vi.spyOn(hostSecurity, "resolveConsumerWindow").mockReturnValue(window);
			const send = vi.spyOn(Messenger.prototype, "send");
			if (failure === "a failed request")
				send.mockRejectedValueOnce(new Error("Consumer did not respond"));
			else send.mockResolvedValueOnce(undefined);
			vi.spyOn(console, "error").mockImplementation(() => {});
			const host = requireValue(
				initHost({ consumerOrigins: window.location.origin, autoInit }),
			);
			const errors: unknown[] = [];
			host.on("error", (payload) => {
				errors.push(payload);
			});
			if (!autoInit) host.init();

			const reason =
				failure === "a failed request"
					? "Consumer did not respond"
					: "Invalid consumer bootstrap response";
			await expect(host.ready).rejects.toThrow(
				forgeFrameError("VALIDATION", reason),
			);
			await Promise.resolve();

			expect(errors).toHaveLength(1);
			expect(errors[0]).toBeInstanceOf(Error);
			expect(errors[0]).toMatchObject({
				message: `Failed to initialize host component: ${reason}`,
				cause: expect.objectContaining({ message: reason }),
			});
		},
	);

	it("reports INIT delivery failures on the host error event", async () => {
		window.name = buildWindowName(createPayload());
		vi.spyOn(hostSecurity, "resolveConsumerWindow").mockReturnValue(window);
		// A consumer that answers INIT with CLOSED keeps that code.
		const error = new ForgeFrameError("CLOSED", "Component has been destroyed");
		const sendSpy = vi
			.spyOn(Messenger.prototype, "send")
			.mockResolvedValueOnce({ props: {} })
			.mockRejectedValue(error);
		const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const host = requireValue(
			initHost({ consumerOrigins: window.location.origin, autoInit: false }),
		);
		const errors: unknown[] = [];
		host.on("error", (payload) => {
			errors.push(payload);
		});

		await host.ready;
		host.init();
		await vi.waitFor(() => expect(errors).toHaveLength(1));

		expect(sendSpy).toHaveBeenLastCalledWith(
			window,
			window.location.origin,
			MESSAGE_NAME.INIT,
			{ sessionId: expect.any(String) },
			undefined,
			undefined,
		);
		expect(errors[0]).toBeInstanceOf(ForgeFrameError);
		expect(errors[0]).toMatchObject({
			code: "CLOSED",
			message:
				"Failed to initialize host component: Component has been destroyed",
			cause: error,
		});
		expect(consoleSpy).toHaveBeenCalledWith(
			"Failed to send init message:",
			error,
		);
	});

	it("should ignore repeated destroy calls after first cleanup", () => {
		const host = createHost();
		const messengerDestroySpy = vi.spyOn(Messenger.prototype, "destroy");
		const bridgeDestroySpy = vi.spyOn(FunctionBridge.prototype, "destroy");

		host.destroy();
		host.destroy();

		expect(messengerDestroySpy).toHaveBeenCalledTimes(1);
		// The host's function bridge and its peer bridge, each destroyed once.
		expect(bridgeDestroySpy).toHaveBeenCalledTimes(2);
		expect(new Set(bridgeDestroySpy.mock.contexts).size).toBe(2);
	});

	it("should return null when initHost is called outside ForgeFrame context", () => {
		window.name = "standalone-window";

		const host = initHost({ consumerOrigins: "*" });

		expect(host).toBeNull();
	});

	it("should fail soft when consumer window cannot be resolved", () => {
		window.name = buildWindowName(createPayload());
		const addEventListenerSpy = vi.spyOn(window, "addEventListener");
		// The test page has neither a parent nor an opener, so it has no consumer.
		const resolveConsumerWindow = vi.spyOn(
			hostSecurity,
			"resolveConsumerWindow",
		);

		const host = initHost({ consumerOrigins: "*" });
		const messageAddCount = addEventListenerSpy.mock.calls.filter(
			([eventName]) => eventName === "message",
		).length;

		expect(resolveConsumerWindow).toHaveBeenCalledOnce();
		// jsdom's missing opener reads as undefined; browsers give null.
		expect(resolveConsumerWindow.mock.results[0]?.value ?? null).toBeNull();
		expect(host).toBeNull();
		expect(getHost()).toBeNull();
		expect(messageAddCount).toBe(0);
	});
});
