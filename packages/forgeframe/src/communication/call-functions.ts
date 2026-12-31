/**
 * @packageDocumentation
 * Lifetime of functions that cross in the arguments and results of calls.
 *
 * @remarks
 * Nothing replaces these functions, as an update replaces the callbacks of the
 * previous props. The window that owns one therefore keeps it until the other
 * window has collected its wrapper. A message says so, with the number
 * of times the function had arrived, because the owner can send it again while
 * that message is on its way.
 */

import { ForgeFrameError } from "../errors";
import type { FunctionChecks } from "../props/function-checks";
import { generateShortUID } from "../utils/uid";
import type { CallableFunction, FunctionRef } from "./types";
import { createFunctionRef } from "./value-codec";

/**
 * Functions one window keeps for the other in a session. It bounds what a
 * window that never releases its wrappers can hold. A busy page must not reach
 * it between two collections: Firefox, whose collector waits longest, peaked at
 * about 70,000 in 400,000 calls made without a pause.
 */
const MAX_CALL_FUNCTIONS = 500_000;

/**
 * Functions of one widget that another one keeps, which this window relays. A
 * separate share, so that no widget can use up that of this window or of
 * another widget.
 */
const MAX_RELAYED_FUNCTIONS = 100_000;

/** A function this window sent, until every copy of it is released. */
interface SentFunction {
	fn: CallableFunction;
	checks: FunctionChecks | undefined;
	/** The session of the third window that it came from, if any. */
	owner: CallFunctions | undefined;
	/** Times it was sent and not yet released. */
	copies: number;
}

/** A wrapper this window received. It must not hold the wrapper strongly. */
interface ReceivedFunction {
	id: string;
	checks: FunctionChecks | undefined;
	wrapper: WeakRef<CallableFunction>;
	/** Times it arrived as this wrapper. */
	copies: number;
	session: object;
}

/** Released functions: each ID with the number of copies. @internal */
export type FunctionReleases = [id: string, copies: number][];

/**
 * Both ends of the functions that cross in calls: the ones this window sent,
 * and the wrappers it received.
 * @internal
 */
export class CallFunctions {
	#sent = new Map<string, SentFunction>();
	/** The IDs in `#sent`, by owner. */
	#shares = new Map<CallFunctions | undefined, Set<string>>();
	/** The sessions in which functions of this one are sent. */
	#relays = new Set<CallFunctions>();
	/** A sent function's IDs: one per set of checks. */
	#sentIds = new WeakMap<
		CallableFunction,
		Map<FunctionChecks | undefined, string>
	>();
	#received = new Map<string, ReceivedFunction>();
	/** Copies collected since the last release message. */
	#released = new Map<string, number>();
	#session: object = {};
	readonly #collected = new FinalizationRegistry<ReceivedFunction>((entry) =>
		this.#release(entry),
	);

	/** @param postReleases - Tells the other window which copies are gone */
	constructor(private postReleases: (releases: FunctionReleases) => void) {}

	/** Identifies the current session; a new one starts with {@link clear}. */
	get session(): object {
		return this.#session;
	}

	/**
	 * Registers one more copy of a function. The same function under the same
	 * checks keeps its ID while it is held, so it arrives as the same wrapper.
	 *
	 * @param registered - Collects the ID, for {@link rollBack}
	 * @param origin - The session that the function came from
	 * @throws ForgeFrameError `CAPACITY` when the other window holds too many
	 */
	send(
		fn: CallableFunction,
		checks: FunctionChecks | undefined,
		registered: string[],
		origin?: CallFunctions,
	): FunctionRef {
		const ids = this.#sentIds.get(fn) ?? new Map();
		const id: string = ids.get(checks) ?? generateShortUID();
		let entry = this.#sent.get(id);
		if (!entry) {
			const owner = origin === this ? undefined : origin;
			const share = this.#shares.get(owner) ?? new Set();
			const limit = owner ? MAX_RELAYED_FUNCTIONS : MAX_CALL_FUNCTIONS;
			if (share.size >= limit)
				throw new ForgeFrameError(
					"CAPACITY",
					`The other window already holds ${limit} functions from earlier calls`,
				);
			entry = { fn, checks, owner, copies: 0 };
			this.#sent.set(id, entry);
			this.#shares.set(owner, share.add(id));
			if (owner) owner.#relays.add(this);
			this.#sentIds.set(fn, ids.set(checks, id));
		}
		entry.copies++;
		registered.push(id);
		return createFunctionRef(id, fn);
	}

	/** Undoes the registrations of a message that was not sent. */
	rollBack(registered: readonly string[]): void {
		for (const id of registered) this.#removeCopies(id, 1);
	}

	/** Finds a function this window sent. */
	find(id: string): SentFunction | undefined {
		return this.#sent.get(id);
	}

	/** Applies the other window's release message; malformed entries are ignored. */
	acceptReleases(releases: unknown): void {
		if (!Array.isArray(releases)) return;
		for (const release of releases) {
			if (!Array.isArray(release)) continue;
			const [id, copies] = release;
			if (Number.isInteger(copies) && copies > 0)
				this.#removeCopies(id, copies);
		}
	}

	#removeCopies(id: string, copies: number): void {
		const entry = this.#sent.get(id);
		if (!entry) return;
		entry.copies -= copies;
		if (entry.copies > 0) return;
		this.#sent.delete(id);
		this.#sentIds.get(entry.fn)?.delete(entry.checks);
		this.#shares.get(entry.owner)?.delete(id);
	}

	/** Forgets the functions of another session, which has ended. */
	#endShare(owner: CallFunctions): void {
		for (const id of this.#shares.get(owner) ?? [])
			this.#removeCopies(id, Number.POSITIVE_INFINITY);
		this.#shares.delete(owner);
	}

	/** Returns the live wrapper of a received function, or a new one. */
	receive(
		{ id }: FunctionRef,
		checks: FunctionChecks | undefined,
		createWrapper: () => CallableFunction,
	): CallableFunction {
		const known = this.#received.get(id);
		const live = known?.checks === checks && known?.wrapper.deref();
		if (known && live) {
			known.copies++;
			return live;
		}
		const wrapper = createWrapper();
		const entry: ReceivedFunction = {
			id,
			checks,
			wrapper: new WeakRef(wrapper),
			copies: 1,
			session: this.#session,
		};
		this.#received.set(id, entry);
		this.#collected.register(wrapper, entry);
		return wrapper;
	}

	/** Queues a collected wrapper's copies; one message carries a whole collection. */
	#release(entry: ReceivedFunction): void {
		if (entry.session !== this.#session) return;
		// A function that arrived again after the collection has a newer entry.
		if (this.#received.get(entry.id) === entry) this.#received.delete(entry.id);
		if (this.#released.size === 0)
			setTimeout(() => {
				const releases = [...this.#released];
				this.#released.clear();
				if (releases.length > 0) this.postReleases(releases);
			});
		this.#released.set(
			entry.id,
			(this.#released.get(entry.id) ?? 0) + entry.copies,
		);
	}

	/**
	 * Ends the session: forgets every function on both ends, and those that other
	 * windows got from this one. IDs are never used again, so a late message of
	 * the old session finds nothing.
	 */
	clear(): void {
		this.#session = {};
		for (const relay of this.#relays) relay.#endShare(this);
		this.#relays.clear();
		for (const owner of this.#shares.keys())
			if (owner) owner.#relays.delete(this);
		this.#shares.clear();
		this.#sent.clear();
		this.#sentIds = new WeakMap();
		this.#received.clear();
		this.#released.clear();
	}
}
