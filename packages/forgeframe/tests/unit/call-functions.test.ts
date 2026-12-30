/**
 * Unit tests for `@/communication/call-functions`: the count of copies that
 * decides when the window that owns a function may drop it.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FunctionBridge } from "@/communication/bridge";
import {
	CallFunctions,
	type FunctionReleases,
} from "@/communication/call-functions";
import { MESSAGE_NAME } from "@/constants";
import { FunctionChecks } from "@/props/function-checks";
import { collectGarbage } from "../collect-garbage";
import { forgeFrameError } from "../forgeframe-error";
import { requireValue } from "../require-value";

const checks = () => new FunctionChecks({ args: [] });

describe("sent functions", () => {
	let functions: CallFunctions;
	beforeEach(() => {
		functions = new CallFunctions(() => {});
	});
	const send = (fn: () => unknown, declared?: FunctionChecks) =>
		functions.send(fn, declared, []).id;

	it("keeps the ID while a copy is held, one for each set of checks", () => {
		const fn = () => 1;
		const declared = checks();
		const id = send(fn);
		expect(send(fn)).toBe(id);
		expect(send(fn, declared)).not.toBe(id);
		expect(functions.find(id)).toMatchObject({ fn, checks: undefined });
	});

	it("drops a function only when every copy is released, and never reuses its ID", () => {
		const fn = () => 1;
		const id = send(fn);
		send(fn);
		// The other window collected its first copy while the second was on its way.
		functions.acceptReleases([[id, 1]]);
		expect(functions.find(id)?.fn).toBe(fn);
		functions.acceptReleases([[id, 1]]);
		expect(functions.find(id)).toBeUndefined();
		expect(send(fn)).not.toBe(id);
	});

	it("rolls back only the copies of the message that failed", () => {
		const fn = () => 1;
		const id = send(fn);
		const registered: string[] = [];
		functions.send(fn, undefined, registered);
		const fresh = functions.send(() => 2, undefined, registered).id;
		functions.rollBack(registered);
		expect(functions.find(id)?.fn).toBe(fn);
		expect(functions.find(fresh)).toBeUndefined();
		functions.acceptReleases([[id, 1]]);
		expect(functions.find(id)).toBeUndefined();
	});

	it.each([
		["no list", (_id: string) => undefined],
		["entries that are not pairs", (id: string) => [id, null, { id }]],
		["an unknown ID", () => [["other", 1]]],
		["a count of zero", (id: string) => [[id, 0]]],
		["a negative count", (id: string) => [[id, -1]]],
		["a fraction", (id: string) => [[id, 0.5]]],
		["a count that is text", (id: string) => [[id, "1"]]],
	])("ignores a release with %s", (_label, releases) => {
		const id = send(() => 1);
		functions.acceptReleases(releases(id));
		expect(functions.find(id)).toBeDefined();
	});

	it("starts a session without the functions of the last one", () => {
		const fn = () => 1;
		const { session } = functions;
		const id = send(fn);
		functions.clear();
		expect(functions.session).not.toBe(session);
		expect(functions.find(id)).toBeUndefined();
		const next = send(fn);
		expect(next).not.toBe(id);
		// A late release of the old session does not reach the new one.
		functions.acceptReleases([[id, 1]]);
		expect(functions.find(next)?.fn).toBe(fn);
	});
});

/** Nothing limits how long a busy machine needs for a collection. */
const COLLECTION_TIMEOUT_MS = 15_000;
vi.setConfig({ testTimeout: 2 * COLLECTION_TIMEOUT_MS });

describe("received functions", () => {
	const posted = vi.fn<(releases: FunctionReleases) => void>();
	const ref = (id: string) => ({
		__forgeframe_wire_type__: "function" as const,
		id,
		name: id,
	});
	const receive = (
		functions: CallFunctions,
		id: string,
		declared?: FunctionChecks,
	) => functions.receive(ref(id), declared, () => async () => id);

	it("reuse the live wrapper of the same ID and checks", () => {
		const functions = new CallFunctions(posted);
		const wrapper = receive(functions, "a");
		expect(receive(functions, "a")).toBe(wrapper);
		expect(receive(functions, "b")).not.toBe(wrapper);
		expect(receive(functions, "a", checks())).not.toBe(wrapper);
	});

	it("report every copy once, in one message for a whole collection", async () => {
		const functions = new CallFunctions(posted);
		const held = receive(functions, "held");
		(() => {
			receive(functions, "twice");
			receive(functions, "twice");
			receive(functions, "once");
		})();
		await vi.waitFor(async () => {
			await collectGarbage();
			expect(posted.mock.calls.flatMap(([releases]) => releases)).toHaveLength(
				2,
			);
		}, COLLECTION_TIMEOUT_MS);
		expect(posted).toHaveBeenCalledOnce();
		expect(posted.mock.calls[0]?.[0].sort()).toEqual([
			["once", 1],
			["twice", 2],
		]);
		expect(receive(functions, "held")).toBe(held);
	});

	it("keep the newer record when an older wrapper is reported late", () => {
		const collected: ((entry: unknown) => void)[] = [];
		const entries: unknown[] = [];
		vi.stubGlobal(
			"FinalizationRegistry",
			class {
				constructor(callback: (entry: unknown) => void) {
					collected.push(callback);
				}
				register(_wrapper: object, entry: unknown) {
					entries.push(entry);
				}
			},
		);
		vi.stubGlobal(
			"WeakRef",
			class {
				#gone = false;
				constructor(readonly target: object) {
					weakRefs.push(() => (this.#gone = true));
				}
				deref() {
					return this.#gone ? undefined : this.target;
				}
			},
		);
		const weakRefs: (() => void)[] = [];
		const functions = new CallFunctions(() => {});
		const collect = (index: number) => {
			weakRefs[index]?.();
			return () => collected[0]?.(entries[index]);
		};

		receive(functions, "a");
		const reportFirst = collect(0);
		// The function arrives again before the engine reports the first wrapper.
		const second = receive(functions, "a");
		reportFirst();
		expect(receive(functions, "a")).toBe(second);
	});

	it("keep no record of a function once its wrapper is reported", async () => {
		let report = (): void => undefined;
		let record: WeakRef<object> | undefined;
		vi.stubGlobal(
			"FinalizationRegistry",
			class {
				constructor(private callback: (entry: object) => void) {}
				register(_wrapper: object, entry: object) {
					record = new WeakRef(entry);
					report = () => this.callback(entry);
				}
			},
		);
		const functions = new CallFunctions(() => {});
		receive(functions, "a");
		report();
		report = () => undefined;

		await vi.waitFor(async () => {
			await collectGarbage();
			expect(record?.deref()).toBeUndefined();
		}, COLLECTION_TIMEOUT_MS);
		// The registry of functions itself is still in use.
		expect(receive(functions, "b")).toBeTypeOf("function");
	});

	it("report nothing after their session ended", async () => {
		const functions = new CallFunctions(posted);
		(() => {
			receive(functions, "old");
		})();
		functions.clear();
		await collectGarbage();
		expect(posted).not.toHaveBeenCalled();
	});
});

describe("functions of another session", () => {
	const send = (functions: CallFunctions, owner?: CallFunctions) => {
		const fn = () => {};
		return { fn, id: functions.send(fn, undefined, [], owner).id };
	};
	const create = () => new CallFunctions(vi.fn());

	it("have a share of their own, for each session", () => {
		const functions = create();
		const [first, second] = [create(), create()];
		for (let index = 0; index < 100_000; index++) send(functions, first);
		expect(() => send(functions, first)).toThrow(
			forgeFrameError("CAPACITY", "already holds 100000 functions"),
		);
		const other = send(functions, second);
		const own = send(functions);
		expect(functions.find(other.id)?.fn).toBe(other.fn);
		expect(functions.find(own.id)?.fn).toBe(own.fn);
	});

	it("free their share when they are released", () => {
		const functions = create();
		const owner = create();
		const ids = Array.from(
			{ length: 100_000 },
			() => send(functions, owner).id,
		);
		functions.acceptReleases([[ids[0], 1]]);
		send(functions, owner);
		expect(() => send(functions, owner)).toThrow(forgeFrameError("CAPACITY"));
	});

	it("are forgotten when that session ends, and only they", () => {
		const functions = create();
		const [ended, other] = [create(), create()];
		const gone = [send(functions, ended), send(functions, ended)];
		const kept = [send(functions, other), send(functions)];
		ended.clear();
		expect(gone.map(({ id }) => functions.find(id))).toEqual([
			undefined,
			undefined,
		]);
		for (const { id, fn } of kept) expect(functions.find(id)?.fn).toBe(fn);
		// The same function can be sent again, as a new one.
		const again = functions.send(gone[0]?.fn as never, undefined, [], other);
		expect(again.id).not.toBe(gone[0]?.id);
	});

	it("do not keep an ended session in memory", async () => {
		const owner = create();
		const ref = (() => {
			const functions = create();
			send(functions, owner);
			functions.clear();
			return new WeakRef(functions);
		})();
		await vi.waitFor(async () => {
			await collectGarbage();
			expect(ref.deref()).toBeUndefined();
		}, COLLECTION_TIMEOUT_MS);
		owner.clear();
	});

	it("count as their own when they go back to where they came from", () => {
		const functions = create();
		const { id, fn } = send(functions, functions);
		for (let index = 0; index < 100_000; index++) send(functions, functions);
		expect(functions.find(id)?.fn).toBe(fn);
		functions.clear();
		expect(functions.find(id)).toBeUndefined();
	});
});

/** The message with which a window releases functions of ordinary calls. */
const RELEASE = "forgeframe_call_release";

describe("the release message", () => {
	/** A bridge, and what its messenger was given. */
	function createBridge(callMessageName?: string) {
		const handlers = new Map<string, (...args: never[]) => unknown>();
		const trusted = {} as Window;
		const messenger = {
			send: vi.fn((..._args: unknown[]) => Promise.resolve(undefined)),
			rejectPending: vi.fn(),
			on: (name: string, handler: (...args: never[]) => unknown) => {
				handlers.set(name, handler);
			},
		};
		const bridge = new FunctionBridge(
			messenger as never,
			(source) => source.window === trusted,
			callMessageName,
		);
		const receive = (name: string, data: unknown, window: Window = trusted) =>
			handlers.get(name)?.(
				...([
					data,
					{ uid: "test", domain: "https://host.example", window },
				] as never[]),
			);
		return { bridge, handlers, messenger, receive, trusted };
	}

	it("is accepted only from the expected window", async () => {
		const { bridge, messenger, receive, trusted } = createBridge();
		const call = bridge.deserialize(
			{ __forgeframe_wire_type__: "function", id: "remote", name: "remote" },
			trusted,
			"https://host.example",
		);
		await call(() => "listener");
		const { args } = requireValue(messenger.send.mock.calls[0])[3] as {
			args: [{ id: string }];
		};
		const { id } = args[0];
		receive(RELEASE, [[id, 1]], {} as Window);
		await expect(receive(MESSAGE_NAME.CALL, { id, args: [] })).resolves.toBe(
			"listener",
		);
		receive(RELEASE, [[id, 1]]);
		await expect(receive(MESSAGE_NAME.CALL, { id, args: [] })).rejects.toThrow(
			forgeFrameError("CLOSED", "not found"),
		);
	});

	it("goes to the window that sent the function", async () => {
		const { bridge, messenger, receive, trusted } = createBridge();
		const { id } = bridge.serialize(() => {});
		await receive(MESSAGE_NAME.CALL, {
			id,
			args: [{ __forgeframe_wire_type__: "function", id: "f1", name: "f" }],
		});
		await vi.waitFor(async () => {
			await collectGarbage();
			expect(messenger.send).toHaveBeenCalledExactlyOnceWith(
				trusted,
				"https://host.example",
				RELEASE,
				[["f1", 1]],
				null,
			);
		}, COLLECTION_TIMEOUT_MS);
	});

	it("stops waiting for an answer when the session ends", async () => {
		const { bridge, messenger, receive, trusted } = createBridge();
		await receive(MESSAGE_NAME.CALL, {
			id: bridge.serialize(() => {}).id,
			args: [{ __forgeframe_wire_type__: "function", id: "f1", name: "f" }],
		});
		bridge.clearCallFunctions();
		expect(messenger.rejectPending).toHaveBeenCalledExactlyOnceWith(
			RELEASE,
			trusted,
			forgeFrameError("CLOSED", "The session ended"),
		);
	});

	it("has a name of its own for peer calls", async () => {
		const { bridge, handlers, messenger, receive, trusted } = createBridge(
			MESSAGE_NAME.PEER_CALL,
		);
		expect(handlers.has(RELEASE)).toBe(false);
		await receive(MESSAGE_NAME.PEER_CALL, {
			id: bridge.serialize(() => {}).id,
			args: [{ __forgeframe_wire_type__: "function", id: "f1", name: "f" }],
		});
		await vi.waitFor(async () => {
			await collectGarbage();
			expect(messenger.send).toHaveBeenCalledExactlyOnceWith(
				trusted,
				"https://host.example",
				"forgeframe_peer_call_release",
				[["f1", 1]],
				null,
			);
		}, COLLECTION_TIMEOUT_MS);
	});
});
