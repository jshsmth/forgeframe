/**
 * Integration tests for what an application's error carries to the other
 * window: its message, and its name and code as `cause`, never anything else.
 */
import { describe, expect, it, type MockInstance, vi } from "vitest";
import {
	createResponseMessage,
	serializeMessage,
} from "@/communication/protocol";
import type { WireError } from "@/communication/wire-error";
import { create, ForgeFrameError, prop } from "@/index";
import { forgeFrameError } from "../forgeframe-error";
import { requireValue } from "../require-value";
import {
	createIframeIntegrationHarness,
	dispatchForgeFrameRequest,
} from "./helpers";

type Call = () => Promise<unknown>;

let renders = 0;

/** Connects a consumer whose `run` prop is `run`, and a host that exports it. */
async function connect(run: () => unknown) {
	const harness = createIframeIntegrationHarness();
	const Widget = create({
		tag: `error-causes-${renders++}`,
		url: "https://host.example.com/widget",
		props: { run: prop.function.unchecked<() => unknown>() },
		exports: prop.object({ run: prop.function.unchecked<() => unknown>() }),
	});
	const instance = Widget({ run });
	const { host, hostProps } = await harness.renderHost(instance, Widget);
	return { harness, instance, host, run: hostProps.run as Call };
}

/** The error a call rejects with. */
const failure = (call: Promise<unknown>): Promise<Error> =>
	call.then(
		() => expect.unreachable("The call should reject"),
		(error: Error) => error,
	);

function throwing(value: unknown): () => never {
	return () => {
		throw value;
	};
}

class PaymentError extends Error {
	override name = "PaymentError";
	status = 402;
	constructor(
		message: string,
		readonly code?: unknown,
	) {
		super(message, { cause: new Error("the internal database") });
	}
}

/** An error with a getter that throws for each given property. */
function hostileError(...properties: string[]): Error {
	const error = new PaymentError("Card declined", "card_declined");
	for (const property of properties)
		Object.defineProperty(error, property, {
			get: throwing(new Error(`${property} is private`)),
		});
	return error;
}

describe("errors thrown by application code", () => {
	it.each<[string, unknown, string, unknown]>([
		[
			"an error with a string code",
			new PaymentError("Card declined", "card_declined"),
			"Card declined",
			{ name: "PaymentError", code: "card_declined" },
		],
		[
			"an error with a number as its code",
			new PaymentError("Card declined", 402),
			"Card declined",
			{ name: "PaymentError", code: 402 },
		],
		[
			"an error without a code",
			new TypeError("No"),
			"No",
			{ name: "TypeError" },
		],
		[
			"an infinite code",
			new PaymentError("No", Number.POSITIVE_INFINITY),
			"No",
			{ name: "PaymentError" },
		],
		[
			"an object as its code",
			new PaymentError("No", { secret: 1 }),
			"No",
			{ name: "PaymentError" },
		],
		[
			"a code that looks like one of ForgeFrame's",
			new PaymentError("No", "CLOSED"),
			"No",
			{ name: "PaymentError", code: "CLOSED" },
		],
		[
			"a ForgeFrameError of the application",
			new ForgeFrameError("CLOSED", "No"),
			"No",
			{ name: "ForgeFrameError", code: "CLOSED" },
		],
		[
			"a plain object",
			{ name: "Declined", code: "E1", message: "No", detail: "secret" },
			"No",
			{ name: "Declined", code: "E1" },
		],
		["an object without details", { detail: 1 }, "[object Object]", undefined],
		["a string", "No", "No", undefined],
		["undefined", undefined, "undefined", undefined],
		[
			"a name that throws",
			hostileError("name"),
			"Card declined",
			{ code: "card_declined" },
		],
		[
			"a code that throws",
			hostileError("code"),
			"Card declined",
			{ name: "PaymentError" },
		],
		["both throwing", hostileError("name", "code"), "Card declined", undefined],
		[
			"a message that throws",
			hostileError("message"),
			"Unknown error",
			{ name: "PaymentError", code: "card_declined" },
		],
	])("reaches the caller for %s", async (_name, thrown, message, cause) => {
		const { host, instance, run } = await connect(throwing(thrown));
		await host.export({ run: throwing(thrown) });

		for (const call of [run, requireValue(instance.exports).run as Call]) {
			const error = await failure(call());
			expect(error).not.toBeInstanceOf(ForgeFrameError);
			expect(Object.getPrototypeOf(error)).toBe(Error.prototype);
			expect(error.message).toBe(message);
			expect(error.cause).toStrictEqual(cause);
			expect(Object.keys(error)).toEqual([]);
			expect("cause" in error).toBe(cause !== undefined);
		}
	});

	/** A thrown value that even `instanceof` cannot inspect. */
	const hostile = new Proxy(new Error("No"), {
		getPrototypeOf: throwing(new Error("hidden")),
	});

	it("reports a host schema that throws such a value during an update", async () => {
		// The console of Node.js inspects the value, which a browser's does not.
		vi.spyOn(console, "error").mockImplementation(() => undefined);
		const harness = createIframeIntegrationHarness();
		const definitions = { amount: prop.any<number>() };
		const instance = create({
			tag: "error-causes-hostile-update",
			url: "https://host.example.com/widget",
			props: definitions,
		})({ amount: 1 });
		const { host, hostProps } = await harness.renderHost(instance, {
			amount: {
				"~standard": {
					version: 1 as const,
					vendor: "test",
					validate: (value: unknown) => {
						if (value === 1) return { value };
						throw hostile;
					},
				},
			},
		});
		const reported = vi.fn();
		host.on("error", reported);

		const error = await failure(instance.updateProps({ amount: 2 }));
		expect(error).toEqual(forgeFrameError("VALIDATION"));
		expect(reported).toHaveBeenCalledExactlyOnceWith(
			forgeFrameError("VALIDATION"),
		);
		expect(hostProps.amount).toBe(1);
	});

	it("answers a call when a schema throws a value that cannot even be inspected", async () => {
		const run = prop.function({
			args: [
				{
					"~standard": {
						version: 1 as const,
						vendor: "test",
						validate: throwing(hostile),
					},
				},
			],
		});
		const harness = createIframeIntegrationHarness();
		const Widget = create({
			tag: "error-causes-hostile-schema",
			url: "https://host.example.com/widget",
			props: { run },
		});
		const { hostProps } = await harness.renderHost(
			Widget({ run: () => undefined }),
			Widget,
		);

		const error = await failure((hostProps.run as (value: 1) => never)(1));
		expect(error).not.toBeInstanceOf(ForgeFrameError);
	});

	it("sends nothing but the message, name and code", async () => {
		const error = new PaymentError("Card declined", "card_declined");
		const { harness, host, run } = await connect(throwing(error));
		const toHost = vi.spyOn(harness.hostWindow, "postMessage");
		const toConsumer = vi.spyOn(harness.consumerWindow, "postMessage");

		await failure(run());
		await host.reportError(error);

		const sent = [...toHost.mock.calls, ...toConsumer.mock.calls]
			.map(([data]) => String(data))
			.join();
		expect(sent).toContain("card_declined");
		expect(sent).not.toMatch(/stack|internal database|402|error-causes\.test/);
	});

	it("keeps the first error's name and code when a callback is forwarded", async () => {
		const { host, instance, run } = await connect(
			throwing(new PaymentError("Card declined", "card_declined")),
		);
		// The consumer's own callback goes to the host and back as an export.
		await host.export({ run });

		const error = await failure((requireValue(instance.exports).run as Call)());

		expect(error.message).toBe("Card declined");
		expect(error.cause).toEqual({
			name: "PaymentError",
			code: "card_declined",
		});
	});

	it("keeps the first error's name and code when a callback calls the other window back", async () => {
		const callBack = async (confirm: Call) => {
			await confirm();
		};
		const { run } = await connect(callBack as () => unknown);
		const confirm = throwing(new PaymentError("Declined", "card_declined"));

		const error = await failure(
			(run as (fn: unknown) => Promise<unknown>)(confirm),
		);

		expect(error.message).toBe("Declined");
		expect(error.cause).toEqual({
			name: "PaymentError",
			code: "card_declined",
		});
	});

	it.each([
		["code", { code: "retry" }, { name: "PaymentError", code: "retry" }],
		["name", { name: "Retry" }, { name: "Retry", code: "card_declined" }],
	])(
		"sends the %s that a callback gave the error it passes on",
		async (_field, own, expected) => {
			const callBack = async (confirm: Call) => {
				await confirm().catch((error: Error) => {
					throw Object.assign(error, own);
				});
			};
			const { run } = await connect(callBack as () => unknown);
			const confirm = throwing(new PaymentError("Declined", "card_declined"));

			const error = await failure(
				(run as (fn: unknown) => Promise<unknown>)(confirm),
			);

			expect(error.cause).toEqual(expected);
		},
	);

	it("leaves an error that ForgeFrame raised with its own code and no cause", async () => {
		const { run } = await connect(() => new Map());

		const error = await failure(run());

		expect(error).toEqual(forgeFrameError("VALIDATION", "Map"));
		expect("cause" in error).toBe(false);
	});
});

describe("host.reportError()", () => {
	it.each<[string, unknown, string, unknown]>([
		[
			"an application error",
			new PaymentError("Card declined", "card_declined"),
			"Card declined",
			{ name: "PaymentError", code: "card_declined" },
		],
		[
			"a ForgeFrameError",
			new ForgeFrameError("CLOSED", "No"),
			"No",
			{ name: "ForgeFrameError", code: "CLOSED" },
		],
		[
			"an error whose fields all throw",
			hostileError("name", "code", "message"),
			"Unknown error",
			undefined,
		],
		["a value that is not an error", "offline", "offline", undefined],
	])("reports %s", async (_name, reported, message, cause) => {
		const { host, instance } = await connect(() => undefined);
		const onError = vi.fn<(error: Error) => void>();
		instance.event.on("error", onError);

		await host.reportError(reported as Error);

		const [error] = requireValue(onError.mock.calls[0]);
		expect(error).not.toBeInstanceOf(ForgeFrameError);
		expect(error.message).toBe(message);
		expect(error.cause).toStrictEqual(cause);
	});
});

describe("a cause that another version or a broken peer sends", () => {
	/** Answers the host's first request with an error, as the consumer. */
	function answer(
		harness: Awaited<ReturnType<typeof connect>>["harness"],
		toConsumer: MockInstance<typeof window.postMessage>,
		error: WireError,
	): void {
		const request = JSON.parse(
			String(toConsumer.mock.calls[0]?.[0]).replace("forgeframe:", ""),
		);
		const response = createResponseMessage(request.id, undefined, {
			uid: request.source.uid,
			domain: harness.consumerOrigin,
		});
		response.error = error;
		harness.hostWindow.dispatchEvent(
			new harness.hostWindow.MessageEvent("message", {
				data: serializeMessage(response),
				origin: harness.consumerOrigin,
				source: harness.consumerWindow,
			}),
		);
	}

	it.each<[unknown, unknown]>([
		[undefined, undefined],
		[null, undefined],
		["text", undefined],
		[[], undefined],
		[{ name: 1, code: { nested: true } }, undefined],
		[{ name: "Declined", code: null, stack: "secret" }, { name: "Declined" }],
		[{ code: 7, name: ["x"] }, { code: 7 }],
	])("still delivers the message for %j", async (cause, expected) => {
		const { harness, run } = await connect(() => new Promise(() => undefined));
		const toConsumer = vi.spyOn(harness.consumerWindow, "postMessage");
		const result = failure(run());
		answer(harness, toConsumer, { message: "No", cause: cause as never });

		const error = await result;
		expect(error.message).toBe("No");
		expect(error.cause).toStrictEqual(expected);
	});

	it("keeps a ForgeFrame code that only a later 3.x release knows", async () => {
		const { harness, run } = await connect(() => new Promise(() => undefined));
		const toConsumer = vi.spyOn(harness.consumerWindow, "postMessage");
		const result = failure(run());
		answer(harness, toConsumer, {
			message: "Too many calls",
			code: "RATE_LIMITED",
		});

		const error = await result;
		expect(error).toBeInstanceOf(ForgeFrameError);
		expect(error).toMatchObject({
			code: "RATE_LIMITED",
			message: "Too many calls",
		});
	});

	it("treats an empty code as an application's error", async () => {
		const { harness, run } = await connect(() => new Promise(() => undefined));
		const toConsumer = vi.spyOn(harness.consumerWindow, "postMessage");
		const result = failure(run());
		answer(harness, toConsumer, { message: "No", code: "" });

		const error = await result;
		expect(error).not.toBeInstanceOf(ForgeFrameError);
		expect(error.message).toBe("No");
	});

	it("still reports an error with a malformed cause", async () => {
		const { harness, host, instance } = await connect(() => undefined);
		const onError = vi.fn<(error: Error) => void>();
		instance.event.on("error", onError);

		dispatchForgeFrameRequest({
			targetWindow: harness.consumerWindow,
			sourceWindow: harness.hostWindow,
			origin: harness.hostOrigin,
			name: "forgeframe_error",
			data: { message: "No", cause: ["CLOSED"] },
			claimedUid: host.uid,
		});
		await harness.flushMessages();

		expect(onError).toHaveBeenCalledOnce();
		expect(onError.mock.calls[0]?.[0].cause).toBeUndefined();
	});
});
