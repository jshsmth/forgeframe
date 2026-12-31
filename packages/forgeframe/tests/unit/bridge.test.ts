/**
 * Unit tests for `@/communication/bridge`.
 *
 * Covers function reference lifecycle, recursive serialization/deserialization, and bridge call routing through messenger handlers.
 */
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	onTestFinished,
	vi,
} from "vitest";
import {
	deserializeFunctions,
	FunctionBridge,
	serializeFunctions,
} from "@/communication/bridge";
import type { Messenger } from "@/communication/messenger";
import { MESSAGE_NAME } from "@/constants";
import { ForgeFrameError } from "@/errors";
import { createDeferred } from "@/utils/promise";
import { forgeFrameError } from "../forgeframe-error";
import { requireValue } from "../require-value";

/** Admits every caller where a test exercises serialization rather than source checks. */
const acceptAnySource = () => true;

/** A remote function reference with the given ID, as the wire carries it. */
const remoteRef = (id: string, name = id) => ({
	__forgeframe_wire_type__: "function" as const,
	id,
	name,
});

/** What any encoded function looks like. */
const functionRef = {
	__forgeframe_wire_type__: "function",
	id: expect.any(String),
	name: expect.any(String),
};

/**
 * Creates a messenger test double with handler lookup and a `CALL` trigger helper.
 */
const createMockMessenger = () => {
	const unsubscribed = new WeakSet<object>();
	// A spy keeps on()'s generic signature, which a vi.fn() mock type drops.
	const on: Messenger["on"] = (_name, handler) => () => {
		unsubscribed.add(handler);
	};
	const messenger = {
		send: vi.fn().mockResolvedValue(undefined),
		post: vi.fn(),
		rejectPending: vi.fn(),
		on,
		destroy: vi.fn(),
	};
	const onSpy = vi.spyOn(messenger, "on");
	/**
	 * The latest handler registered for a message name, as a messenger keeps
	 * it, until it is unsubscribed.
	 */
	const getHandler = (name: string) => {
		const handler = onSpy.mock.calls
			.filter(([registered]) => registered === name)
			.at(-1)?.[1];
		return handler && !unsubscribed.has(handler) ? handler : undefined;
	};

	/** Delivers a `CALL` with any data, as a broken peer could send it. */
	const simulateMessage = async (data: unknown) => {
		const handler = getHandler(MESSAGE_NAME.CALL);
		if (!handler) throw new Error("No handler registered");
		return handler(data, {
			uid: "test",
			domain: "https://test.com",
			window,
		});
	};

	return {
		...messenger,
		getHandler,
		simulateMessage,
		simulateCall: (id: string, args: unknown[]) =>
			simulateMessage({ id, args }),
	};
};

describe("FunctionBridge", () => {
	let messenger: ReturnType<typeof createMockMessenger>;
	let bridge: FunctionBridge;

	beforeEach(() => {
		messenger = createMockMessenger();
		bridge = new FunctionBridge(messenger, acceptAnySource);
	});

	afterEach(() => {
		bridge.destroy();
	});

	describe("serialize", () => {
		it("should create function reference", () => {
			const fn = () => "hello";
			const ref = bridge.serialize(fn);

			expect(ref.__forgeframe_wire_type__).toBe("function");
			expect(typeof ref.id).toBe("string");
			expect(ref.name).toBe("fn");
		});

		it('should use "anonymous" for unnamed functions', () => {
			const ref = bridge.serialize(() => {});

			expect(ref.name).toBe("anonymous");
		});

		it("should preserve the ID of the same function across serialization batches", async () => {
			const fn = () => "stable";
			bridge.startBatch();
			const first = bridge.serialize(fn);
			bridge.finishBatch();

			bridge.startBatch();
			const second = bridge.serialize(fn);
			bridge.finishBatch();

			expect(second.id).toBe(first.id);
			await expect(messenger.simulateCall(first.id, [])).resolves.toBe(
				"stable",
			);
		});

		it("should reject calls from an unexpected peer window", async () => {
			const guardedBridge = new FunctionBridge(messenger, () => false);
			const ref = guardedBridge.serialize(() => "private");

			await expect(messenger.simulateCall(ref.id, [])).rejects.toThrow(
				forgeFrameError(
					"ORIGIN_REJECTED",
					"Function call rejected from unexpected window",
				),
			);
			guardedBridge.destroy();
		});

		it("answers liveness checks only from the expected peer window", () => {
			const guardedBridge = new FunctionBridge(
				messenger,
				(source) => source.domain === "https://expected.example",
			);
			// The mock keeps the latest registration: the guarded bridge's handler.
			const liveness = requireValue(
				messenger.getHandler(`${MESSAGE_NAME.CALL}_liveness`),
			);
			const source = (domain: string) => ({
				uid: "test",
				domain,
				window,
			});

			expect(() => liveness({}, source("https://other.example"))).toThrow(
				forgeFrameError(
					"ORIGIN_REJECTED",
					"Liveness check rejected from unexpected window",
				),
			);
			expect(liveness({}, source("https://expected.example"))).toBe(true);
			guardedBridge.destroy();
		});

		it("refuses to start a batch while one is active", () => {
			bridge.startBatch();
			expect(() => bridge.startBatch()).toThrow(
				forgeFrameError("VALIDATION", "batch already active"),
			);
			bridge.abortBatch();
		});

		it("rejects excess local references without evicting existing callbacks", async () => {
			const firstRef = bridge.serialize(() => "first");

			for (let index = 0; index < 499; index += 1) {
				bridge.serialize(() => index);
			}

			expect(() => bridge.serialize(() => "excess")).toThrow(
				forgeFrameError("CAPACITY", "500 distinct callback limit"),
			);
			await expect(messenger.simulateCall(firstRef.id, [])).resolves.toBe(
				"first",
			);
		});
	});

	describe("deserialize", () => {
		it("should send call message when invoked", async () => {
			const targetWin = {} as Window;
			const ref = remoteRef("fn-123");

			const wrapper = bridge.deserialize(
				ref,
				targetWin,
				"https://target.com",
			) as (...args: unknown[]) => Promise<unknown>;

			await wrapper("arg1", "arg2");

			expect(messenger.send).toHaveBeenCalledWith(
				targetWin,
				"https://target.com",
				MESSAGE_NAME.CALL,
				{ id: "fn-123", args: ["arg1", "arg2"] },
				null,
				expect.any(Function),
			);
		});

		it("should cache deserialized functions", () => {
			const targetWin = {} as Window;
			const ref = remoteRef("fn-123");

			const wrapper1 = bridge.deserialize(ref, targetWin, "https://target.com");
			const wrapper2 = bridge.deserialize(ref, targetWin, "https://target.com");

			expect(wrapper1).toBe(wrapper2);
		});

		it("should not reuse a cached wrapper for a different remote window", async () => {
			const firstTarget = {} as Window;
			const secondTarget = {} as Window;
			const ref = remoteRef("fn-shared");

			const firstWrapper = bridge.deserialize(
				ref,
				firstTarget,
				"https://target.com",
			);
			const secondWrapper = bridge.deserialize(
				ref,
				secondTarget,
				"https://target.com",
			) as (...args: unknown[]) => Promise<unknown>;

			expect(secondWrapper).not.toBe(firstWrapper);
			await secondWrapper("next-window");
			expect(messenger.send).toHaveBeenLastCalledWith(
				secondTarget,
				"https://target.com",
				MESSAGE_NAME.CALL,
				{ id: "fn-shared", args: ["next-window"] },
				null,
				expect.any(Function),
			);
		});

		const TARGET_ORIGIN = "https://target.com";

		it("should evict the oldest cached remote wrapper when capacity is exceeded", () => {
			const targetWin = {} as Window;
			const deserialize = (id: string, name?: string) =>
				bridge.deserialize(remoteRef(id, name), targetWin, TARGET_ORIGIN);
			const firstWrapper = deserialize("fn-first", "first");
			const wrappers = Array.from({ length: 500 }, (_, index) =>
				deserialize(`fn-${index}`),
			);

			const recreatedWrapper = deserialize("fn-first", "first");

			expect(recreatedWrapper).not.toBe(firstWrapper);
			expect(recreatedWrapper.name).toBe("first");
			// The newest wrapper stays cached; re-adding the first evicted the next oldest.
			expect(deserialize("fn-499")).toBe(wrappers[499]);
			expect(deserialize("fn-0")).not.toBe(wrappers[0]);
		});

		it("keeps a reused remote wrapper when newer callbacks fill the cache", () => {
			const targetWin = {} as Window;
			const deserialize = (id: string) =>
				bridge.deserialize(remoteRef(id), targetWin, TARGET_ORIGIN);
			const stableWrapper = deserialize("fn-stable");

			// Each update reuses the stable callback, then adds 499 fresh ones.
			for (let update = 0; update < 3; update++) {
				expect(deserialize("fn-stable")).toBe(stableWrapper);
				for (let index = 0; index < 499; index++) {
					deserialize(`fn-${update}-${index}`);
				}
			}

			expect(deserialize("fn-stable")).toBe(stableWrapper);
		});
	});

	describe("call handler", () => {
		it("should invoke local function when called", async () => {
			const localFn = vi.fn().mockReturnValue("result");
			const ref = bridge.serialize(localFn);

			const result = await messenger.simulateCall(ref.id, ["arg1", "arg2"]);

			expect(localFn).toHaveBeenCalledWith("arg1", "arg2");
			expect(result).toBe("result");
		});

		it("should throw for unknown function ID", async () => {
			await expect(messenger.simulateCall("unknown-id", [])).rejects.toThrow(
				forgeFrameError("CLOSED", 'Function with id "unknown-id" not found'),
			);
		});

		it.each([undefined, null, {}, { id: "a" }, { id: 1, args: [] }])(
			"should reject the malformed call %j",
			async (call) => {
				await expect(messenger.simulateMessage(call)).rejects.toThrow(
					forgeFrameError("VALIDATION", "Malformed function call"),
				);
			},
		);

		it("strips the code from an application callback's ForgeFrameError", async () => {
			const ref = bridge.serialize(() => {
				throw new ForgeFrameError("CAPACITY", "app failure");
			});

			const error = await messenger
				.simulateCall(ref.id, [])
				.catch((caught: unknown) => caught);

			expect(error).not.toBeInstanceOf(ForgeFrameError);
			expect((error as Error).message).toBe("app failure");
		});

		it("keeps the code of a relayed remote wrapper's own failure", async () => {
			const peerWindow = {} as Window;
			const relayed = bridge.deserialize(
				remoteRef("peer-fn", "reset"),
				peerWindow,
				"https://peer.example",
			);
			bridge.endRemoteSession(peerWindow, "Peer closed");
			const ref = bridge.serialize(relayed);

			const error = await messenger
				.simulateCall(ref.id, [])
				.catch((caught: unknown) => caught);

			expect(error).toEqual(forgeFrameError("CLOSED"));
		});
	});

	describe("liveness checks", () => {
		it("ignores a timed-out check whose calls already settled", async () => {
			vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
			try {
				const targetWin = {} as Window;
				const livenessName = `${MESSAGE_NAME.CALL}_liveness`;
				const firstCheck = createDeferred<unknown>();
				const firstCall = createDeferred<unknown>();
				let calls = 0;
				messenger.send.mockImplementation(
					(_win: Window, _domain: string, name: string) => {
						if (name === livenessName)
							return messenger.send.mock.calls.filter(
								([, , sent]) => sent === livenessName,
							).length === 1
								? firstCheck.promise
								: new Promise(() => {});
						calls++;
						return calls === 1 ? firstCall.promise : new Promise(() => {});
					},
				);
				const wrapper = bridge.deserialize(
					remoteRef("fn-live", "live"),
					targetWin,
					"https://target.com",
				) as () => Promise<unknown>;

				const settled = wrapper();
				await vi.advanceTimersByTimeAsync(10_000);
				firstCall.resolve("done");
				await settled;
				void wrapper();
				firstCheck.reject(new Error("Liveness check timed out"));
				await vi.advanceTimersByTimeAsync(0);

				// The newer call keeps waiting and gets a check of its own.
				expect(messenger.rejectPending).not.toHaveBeenCalled();
				await vi.advanceTimersByTimeAsync(10_000);
				expect(
					messenger.send.mock.calls.filter(
						([, , name]) => name === livenessName,
					),
				).toHaveLength(2);
			} finally {
				vi.useRealTimers();
			}
		});
	});
	describe("batch lifecycle", () => {
		it("preserves callback IDs across a new-session reset without retaining old functions", async () => {
			const callback = () => 42;
			const previous = bridge.serialize(callback);
			bridge.clearLocal(true);
			await expect(messenger.simulateCall(previous.id, [])).rejects.toThrow(
				forgeFrameError("CLOSED", "not found"),
			);
			bridge.startBatch();
			expect(bridge.serialize(callback).id).toBe(previous.id);
			bridge.finishBatch();
			await expect(messenger.simulateCall(previous.id, [])).resolves.toBe(42);
		});

		it("replaces all 500 callbacks atomically and admits staged calls before acknowledgement", async () => {
			bridge.startBatch();
			const previous = Array.from({ length: 500 }, (_, index) =>
				bridge.serialize(() => index),
			);
			bridge.finishBatch();
			bridge.startBatch();
			const next = Array.from({ length: 500 }, (_, index) =>
				bridge.serialize(() => index + 500),
			);
			await expect(
				messenger.simulateCall(previous[0]?.id ?? "", []),
			).resolves.toBe(0);
			await expect(
				messenger.simulateCall(next[499]?.id ?? "", []),
			).resolves.toBe(999);
			expect(() => bridge.serialize(() => 1000)).toThrow(
				forgeFrameError("CAPACITY", "500 distinct callback limit"),
			);
			bridge.finishBatch();
			await expect(
				messenger.simulateCall(previous[0]?.id ?? "", []),
			).rejects.toThrow(forgeFrameError("CLOSED", "not found"));
			await expect(messenger.simulateCall(next[0]?.id ?? "", [])).resolves.toBe(
				500,
			);
		});

		it("rolls back partial serialization and reuses existing identities", async () => {
			const original = () => "original";
			const previous = bridge.serialize(original);
			bridge.startBatch();
			for (let index = 0; index < 600; index++) {
				expect(bridge.serialize(original).id).toBe(previous.id);
			}
			const staged = bridge.serialize(() => "staged");
			bridge.abortBatch();
			await expect(messenger.simulateCall(previous.id, [])).resolves.toBe(
				"original",
			);
			await expect(messenger.simulateCall(staged.id, [])).rejects.toThrow(
				forgeFrameError("CLOSED", "not found"),
			);
			bridge.startBatch();
			expect(bridge.serialize(original).id).toBe(previous.id);
			bridge.finishBatch();
		});

		it("bounds failed-delivery retention and recovers through an acknowledged retry", async () => {
			bridge.startBatch();
			const previous = Array.from({ length: 500 }, (_, index) =>
				bridge.serialize(() => index),
			);
			bridge.finishBatch();
			const callbacks = Array.from(
				{ length: 500 },
				(_, index) => () => index + 500,
			);
			bridge.startBatch();
			const next = callbacks.map((fn) => bridge.serialize(fn));
			bridge.finishBatch(true);
			for (let attempt = 0; attempt < 3; attempt++) {
				bridge.startBatch();
				expect(() => bridge.serialize(() => attempt)).toThrow(
					forgeFrameError("CAPACITY", "recovery pool is full"),
				);
				bridge.abortBatch();
			}
			await expect(
				messenger.simulateCall(previous[0]?.id ?? "", []),
			).resolves.toBe(0);
			await expect(messenger.simulateCall(next[0]?.id ?? "", [])).resolves.toBe(
				500,
			);
			bridge.startBatch();
			callbacks.forEach((fn, index) => {
				expect(bridge.serialize(fn).id).toBe(next[index]?.id);
			});
			bridge.finishBatch();
			await expect(
				messenger.simulateCall(previous[0]?.id ?? "", []),
			).rejects.toThrow(forgeFrameError("CLOSED", "not found"));
			await expect(
				messenger.simulateCall(next[499]?.id ?? "", []),
			).resolves.toBe(999);
			bridge.startBatch();
			const fresh = bridge.serialize(() => "new capacity");
			bridge.finishBatch();
			await expect(
				messenger.simulateCall(next[0]?.id ?? "", []),
			).rejects.toThrow(forgeFrameError("CLOSED", "not found"));
			await expect(messenger.simulateCall(fresh.id, [])).resolves.toBe(
				"new capacity",
			);
		});

		it("rejects append overflow atomically and clears recovery references on reset", async () => {
			bridge.startBatch("append");
			const first = bridge.serialize(() => "first");
			for (let index = 0; index < 498; index++) bridge.serialize(() => index);
			bridge.finishBatch(true);
			bridge.startBatch("append");
			const staged = bridge.serialize(() => "staged");
			expect(() => bridge.serialize(() => "overflow")).toThrow(
				forgeFrameError("CAPACITY", "500 distinct callback limit"),
			);
			bridge.abortBatch();
			await expect(messenger.simulateCall(first.id, [])).resolves.toBe("first");
			await expect(messenger.simulateCall(staged.id, [])).rejects.toThrow(
				forgeFrameError("CLOSED", "not found"),
			);
			bridge.clearLocal();
			await expect(messenger.simulateCall(first.id, [])).rejects.toThrow(
				forgeFrameError("CLOSED", "not found"),
			);
			bridge.startBatch();
			const fresh = bridge.serialize(() => "fresh session");
			bridge.finishBatch();
			await expect(messenger.simulateCall(fresh.id, [])).resolves.toBe(
				"fresh session",
			);
			bridge.destroy();
			await expect(messenger.simulateCall(fresh.id, [])).rejects.toThrow(
				forgeFrameError("CLOSED", "not found"),
			);
		});
		it("should remove stale local references when finishing a new batch", async () => {
			const firstRef = bridge.serialize(() => "first");
			bridge.startBatch();
			const secondRef = bridge.serialize(() => "second");

			bridge.finishBatch();

			await expect(messenger.simulateCall(firstRef.id, [])).rejects.toThrow(
				forgeFrameError(
					"CLOSED",
					`Function with id "${firstRef.id}" not found`,
				),
			);
			await expect(messenger.simulateCall(secondRef.id, [])).resolves.toBe(
				"second",
			);
		});
	});
});

describe("serializeFunctions", () => {
	let messenger: ReturnType<typeof createMockMessenger>;
	let bridge: FunctionBridge;

	beforeEach(() => {
		messenger = createMockMessenger();
		bridge = new FunctionBridge(messenger, acceptAnySource);
	});

	afterEach(() => {
		bridge.destroy();
	});

	it("should serialize functions in nested object", () => {
		const obj = {
			nested: {
				deep: {
					fn: () => "deep",
				},
			},
		};

		const result = serializeFunctions(obj, bridge) as {
			nested: { deep: { fn: unknown } };
		};

		expect(result.nested.deep.fn).toEqual(functionRef);
	});

	it("should serialize functions in array", () => {
		const arr = [() => "first", "string", () => "second"];

		const result = serializeFunctions(arr, bridge) as unknown[];

		expect(result[0]).toEqual(functionRef);
		expect(result[1]).toBe("string");
		expect(result[2]).toEqual(functionRef);
	});

	it("rejects a toJSON() result that contains its own source as a cycle", () => {
		class SelfReferencing {
			toJSON() {
				return { self: this };
			}
		}
		expect(() => serializeFunctions(new SelfReferencing(), bridge)).toThrow(
			forgeFrameError("VALIDATION", "Circular reference detected at self"),
		);
		expect(() =>
			serializeFunctions({ items: [new SelfReferencing()] }, bridge),
		).toThrow(
			forgeFrameError(
				"VALIDATION",
				"Circular reference detected at items.0.self",
			),
		);
	});

	it("should preserve primitives", () => {
		expect(serializeFunctions("string", bridge)).toBe("string");
		expect(serializeFunctions(42, bridge)).toBe(42);
		expect(serializeFunctions(true, bridge)).toBe(true);
		expect(serializeFunctions(null, bridge)).toBe(null);
	});

	it("should allow shared object references that are not circular", () => {
		const shared = { fn: () => "ok" };
		const value = { first: shared, second: shared };

		const result = serializeFunctions(value, bridge) as {
			first: { fn: unknown };
			second: { fn: unknown };
		};

		expect(result.first.fn).toEqual(functionRef);
		expect(result.second.fn).toEqual(functionRef);
	});

	it("should throw on circular object references", () => {
		const value: Record<string, unknown> = {};
		value.self = value;

		expect(() => serializeFunctions(value, bridge)).toThrow(
			forgeFrameError("VALIDATION", "Circular reference detected"),
		);
	});

	it("should throw on circular array references", () => {
		const value: unknown[] = [];
		value.push(value);

		expect(() => serializeFunctions(value, bridge)).toThrow(
			forgeFrameError(
				"VALIDATION",
				"Circular reference detected at 0 - arrays cannot contain circular references",
			),
		);
	});

	it("should block __proto__ while preserving constructor/prototype keys when serializing objects", () => {
		const value: Record<string, unknown> = Object.create(null) as Record<
			string,
			unknown
		>;
		value.safe = 42;
		// An own __proto__ data property (the kind JSON.parse creates), set on a
		// null-prototype object so it is not the prototype accessor.
		Reflect.set(value, "__proto__", {
			leaked: true,
		});
		Reflect.set(value, "constructor", {
			prototype: {
				ignored: true,
			},
		});

		const result = serializeFunctions(value, bridge) as Record<string, unknown>;

		expect(result.safe).toBe(42);
		expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
		expect("leaked" in result).toBe(false);
		expect(Object.hasOwn(result, "__proto__")).toBe(false);
		expect(Object.hasOwn(result, "constructor")).toBe(true);
		expect(result.constructor).toEqual({
			prototype: {
				ignored: true,
			},
		});
	});
});

describe("wire markers", () => {
	const decode = (value: unknown) => {
		const bridge = new FunctionBridge(createMockMessenger(), acceptAnySource);
		onTestFinished(() => bridge.destroy());
		return deserializeFunctions(
			value,
			bridge,
			{} as Window,
			"https://target.com",
		);
	};

	it("ignores extra marker fields a later release may add", () => {
		expect(typeof decode({ ...remoteRef("fn-1"), once: true })).toBe(
			"function",
		);
		expect(
			decode({
				__forgeframe_wire_type__: "date",
				__forgeframe_wire_value__: "2026-01-01T00:00:00.000Z",
				zone: "UTC",
			}),
		).toEqual(new Date("2026-01-01T00:00:00.000Z"));
		expect(
			decode({
				__forgeframe_wire_type__: "record",
				__forgeframe_wire_value__: { __forgeframe_wire_type__: "date" },
				note: 1,
			}),
		).toEqual({ __forgeframe_wire_type__: "date" });
	});

	it.each([
		["an unknown type", { __forgeframe_wire_type__: "bigint" }],
		["a type that is not a string", { __forgeframe_wire_type__: null }],
		["a date without a value", { __forgeframe_wire_type__: "date" }],
		[
			"a record without an object",
			{ __forgeframe_wire_type__: "record", __forgeframe_wire_value__: [] },
		],
		["a function without an ID", { __forgeframe_wire_type__: "function" }],
	])("rejects %s with VALIDATION", (_label, marker) => {
		for (const value of [marker, { nested: [marker] }])
			expect(() => decode(value)).toThrow(
				forgeFrameError("VALIDATION", "marker"),
			);
	});
});

describe("deserializeFunctions", () => {
	let messenger: ReturnType<typeof createMockMessenger>;
	let bridge: FunctionBridge;
	const targetWin = {} as Window;
	const targetOrigin = "https://target.com";

	beforeEach(() => {
		messenger = createMockMessenger();
		bridge = new FunctionBridge(messenger, acceptAnySource);
	});

	afterEach(() => {
		bridge.destroy();
	});

	it("should deserialize functions in nested object", () => {
		const obj = {
			nested: {
				fn: remoteRef("fn-1"),
			},
		};

		const result = deserializeFunctions(
			obj,
			bridge,
			targetWin,
			targetOrigin,
		) as { nested: { fn: unknown } };

		expect(typeof result.nested.fn).toBe("function");
	});

	it("should deserialize functions in array", () => {
		const arr = [remoteRef("fn-1", "first"), "string"];

		const result = deserializeFunctions(
			arr,
			bridge,
			targetWin,
			targetOrigin,
		) as unknown[];

		expect(typeof result[0]).toBe("function");
		expect(result[1]).toBe("string");
	});

	it("should preserve primitives", () => {
		expect(
			deserializeFunctions("string", bridge, targetWin, targetOrigin),
		).toBe("string");
		expect(deserializeFunctions(42, bridge, targetWin, targetOrigin)).toBe(42);
		expect(deserializeFunctions(true, bridge, targetWin, targetOrigin)).toBe(
			true,
		);
		expect(deserializeFunctions(null, bridge, targetWin, targetOrigin)).toBe(
			null,
		);
	});

	it("should block __proto__ while preserving constructor/prototype keys when deserializing objects", () => {
		const value: Record<string, unknown> = Object.create(null) as Record<
			string,
			unknown
		>;
		value.safe = 42;
		// An own __proto__ data property (the kind JSON.parse creates), set on a
		// null-prototype object so it is not the prototype accessor.
		Reflect.set(value, "__proto__", {
			leaked: true,
		});
		Reflect.set(value, "constructor", {
			prototype: {
				ignored: true,
			},
		});

		const result = deserializeFunctions(
			value,
			bridge,
			targetWin,
			targetOrigin,
		) as Record<string, unknown>;

		expect(result.safe).toBe(42);
		expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
		expect("leaked" in result).toBe(false);
		expect(Object.hasOwn(result, "__proto__")).toBe(false);
		expect(Object.hasOwn(result, "constructor")).toBe(true);
		expect(result.constructor).toEqual({
			prototype: {
				ignored: true,
			},
		});
	});
});
