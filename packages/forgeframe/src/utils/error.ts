/**
 * Converts arbitrary thrown values without letting diagnostic coercion fail.
 * A value that is not an `Error` becomes the `cause` of the returned one.
 * @internal
 */
export function normalizeError(value: unknown): Error {
	try {
		return value instanceof Error
			? value
			: new Error(String(value), { cause: value });
	} catch {
		return new Error("Unknown error", { cause: value });
	}
}

/** An `instanceof` that is false, not a throw, for a proxy that hides its type. @internal */
export function isInstance<T>(
	value: unknown,
	type: abstract new (...args: never[]) => T,
): value is T {
	try {
		return value instanceof type;
	} catch {
		return false;
	}
}
