/**
 * Represents a deferred promise with externally accessible resolve and reject functions.
 *
 * @typeParam T - The type of value the promise will resolve to
 *
 * @internal
 */
export interface Deferred<T> {
	/** The underlying promise that can be awaited */
	promise: Promise<T>;
	/** Function to resolve the promise with a value */
	resolve: (value: T) => void;
	/** Function to reject the promise with an error */
	reject: (error: Error) => void;
}

/**
 * Creates a deferred promise with externally accessible resolve and reject functions.
 *
 * @typeParam T - The type of value the promise will resolve to
 * @returns A {@link Deferred} object containing the promise and its control functions
 *
 * @internal
 */
export function createDeferred<T>(): Deferred<T> {
	let resolve!: (value: T) => void;
	let reject!: (error: Error) => void;

	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});

	return { promise, resolve, reject };
}

/**
 * Calls `start` at most once, when a timeout should begin to run, and returns a
 * function that stops waiting to do so.
 *
 * @internal
 */
export type TimeoutTrigger = (start: () => void) => () => void;

const startAtOnce: TimeoutTrigger = (start) => {
	start();
	return () => undefined;
};

/**
 * Wraps a promise with a timeout, rejecting if the timeout is exceeded.
 *
 * @typeParam T - The type of value the promise will resolve to
 * @param promise - The promise to wrap with a timeout
 * @param ms - The timeout duration in milliseconds
 * @param createError - Builds the rejection when the timeout is exceeded
 * @param trigger - Decides when the timeout starts; at once by default
 * @returns A new promise that resolves with the original value or rejects on timeout
 *
 * @throws The error `createError` builds, when the timeout is exceeded before the promise resolves
 *
 * @remarks
 * The original promise continues executing after timeout, but its result is
 * ignored.
 *
 * @internal
 */
export function promiseTimeout<T>(
	promise: Promise<T>,
	ms: number,
	createError: () => Error,
	trigger: TimeoutTrigger = startAtOnce,
): Promise<T> {
	return new Promise((resolve, reject) => {
		let timeoutId: ReturnType<typeof setTimeout> | undefined;
		const stopTrigger = trigger(() => {
			timeoutId = setTimeout(() => {
				reject(createError());
			}, ms);
		});
		const cancelTimeout = (): void => {
			stopTrigger();
			clearTimeout(timeoutId);
		};

		promise
			.then((value) => {
				cancelTimeout();
				resolve(value);
			})
			.catch((error) => {
				cancelTimeout();
				reject(error);
			});
	});
}

/**
 * Recognizes a promise or thenable, across window realms, that a synchronous
 * callback returned by mistake.
 *
 * @remarks
 * The caller refuses the result synchronously, so its eventual rejection is
 * observed here and cannot surface as a second, unhandled error.
 *
 * @internal
 */
export function observeAsyncResult(result: unknown): boolean {
	if (
		typeof result !== "object" ||
		result === null ||
		!("then" in result) ||
		typeof result.then !== "function"
	)
		return false;
	void Promise.resolve(result).catch(() => undefined);
	return true;
}
