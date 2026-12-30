/**
 * @packageDocumentation
 * How an error crosses to the other window: ForgeFrame's own with its code, an
 * application's with its message, name and code, and never anything else.
 */

import { ForgeFrameError, type ForgeFrameErrorCode } from "../errors";
import { isInstance } from "../utils/error";

/**
 * What the caller learns about an error that application code threw in the
 * other window: the `cause` of the plain `Error` it receives.
 *
 * @remarks
 * Each field is absent when the thrown value has no readable one. The stack,
 * the original `cause` and every other field stay in their own window, because
 * they can expose the internals of the site that owns it.
 *
 * @example
 * ```typescript
 * props.onPay().catch((error: Error) => {
 *   const cause = error.cause as RemoteErrorCause | undefined;
 *   if (cause?.code === 'card_declined') showDeclined();
 * });
 * ```
 *
 * @public
 */
export interface RemoteErrorCause {
	/** The original error's `name`, such as `TypeError`. */
	name?: string;
	/** The original error's `code`, when it is a string or a finite number. */
	code?: string | number;
}

/** An error as it crosses to the other window. @internal */
export interface WireError {
	message: string;
	/**
	 * The `ForgeFrameErrorCode` of an error ForgeFrame raised. Absent for an
	 * application's error, whose own code is in `cause`.
	 */
	code?: string | undefined;
	cause?: RemoteErrorCause | undefined;
}

/** Reads a property of any value; one that throws counts as absent. */
function readField(value: unknown, name: string): unknown {
	try {
		return (value as Record<string, unknown> | null | undefined)?.[name];
	} catch {
		return undefined;
	}
}

/** The name and code of a thrown or received value, or `undefined` without either. */
function readErrorCause(value: unknown): RemoteErrorCause | undefined {
	if (typeof value !== "object") return undefined;
	const name = readField(value, "name");
	const code = readField(value, "code");
	const cause: RemoteErrorCause = {};
	if (typeof name === "string") cause.name = name;
	if (typeof code === "string" || Number.isFinite(code))
		cause.code = code as string | number;
	return Object.keys(cause).length > 0 ? cause : undefined;
}

/**
 * The text of a thrown value. User code can throw anything, and can leave the
 * `message` of an error undefined or assign any value to it.
 */
function readErrorMessage(thrown: unknown): string {
	const message = readField(thrown, "message");
	if (typeof message === "string") return message;
	try {
		if (thrown instanceof Error) return String(message ?? "Unknown error");
		return String(thrown);
	} catch {
		return "Unknown error";
	}
}

/** Errors that {@link errorFromWire} rebuilt from another window's failure. */
const rebuiltErrors = new WeakSet<Error>();

/**
 * Describes an error that application code threw or reported. One that came
 * from another window keeps the first error's name and code, unless the
 * application gave it its own.
 * @internal
 */
export function applicationWireError(thrown: unknown): WireError {
	const own = readErrorCause(thrown);
	const isRebuilt = isInstance(thrown, Error) && rebuiltErrors.has(thrown);
	if (isRebuilt && own?.name === "Error") delete own.name;
	const cause = isRebuilt ? { ...readErrorCause(thrown.cause), ...own } : own;
	return { message: readErrorMessage(thrown), cause };
}

/** A remote call's failure, already described for the window that made the call. */
class CallFailure extends Error {
	constructor(readonly wire: WireError) {
		super(wire.message);
	}
}

/**
 * Describes what a called function threw, as an error to answer the call with.
 *
 * @param thrown - What the function threw. Even a `ForgeFrameError` is the
 * application's own here, so its code never looks like one of ForgeFrame's
 * @param relayed - Whether the function itself calls another window. Then a
 * failure of ForgeFrame keeps its code
 * @internal
 */
export function callFailure(thrown: unknown, relayed: boolean): Error {
	if (relayed && isInstance(thrown, ForgeFrameError)) return thrown;
	return new CallFailure(applicationWireError(thrown));
}

/** Describes any failure of a request for the window that sent it. @internal */
export function toWireError(thrown: unknown): WireError {
	if (isInstance(thrown, CallFailure)) return thrown.wire;
	return isInstance(thrown, ForgeFrameError)
		? { message: readErrorMessage(thrown), code: thrown.code }
		: applicationWireError(thrown);
}

/**
 * Rebuilds an error received from the other window: a `ForgeFrameError` when
 * it carries a code, even one that only a later 3.x release knows, otherwise a
 * plain `Error` with a {@link RemoteErrorCause}, if it has one. It accepts any
 * shape, because a dropped answer would leave the caller waiting for ever.
 * @internal
 */
export function errorFromWire(wire: unknown): Error {
	const received = readField(wire, "message");
	const message =
		typeof received === "string"
			? received
			: "The other window reported an error without a message";
	const code = readField(wire, "code");
	if (typeof code === "string" && code !== "")
		return new ForgeFrameError(code as ForgeFrameErrorCode, message);
	const remote = readErrorCause(readField(wire, "cause"));
	const error = new Error(message, remote && { cause: remote });
	rebuiltErrors.add(error);
	return error;
}
