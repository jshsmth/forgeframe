const objectConstructorSource = Function.prototype.toString.call(Object);

/** Recognizes the Date internal brand across realms, including invalid dates. */
export function isDate(value: unknown): value is Date {
	if (!isObjectRecord(value)) return false;
	try {
		// The tag may only reject, sparing ordinary objects a thrown brand check.
		// Proxies can forge it, so acceptance always needs the brand check below.
		if (
			!(Symbol.toStringTag in value) &&
			Object.prototype.toString.call(value) !== "[object Date]"
		)
			return false;
		Date.prototype.getTime.call(value);
		return true;
	} catch {
		return false;
	}
}

/** Recognizes an error or a `DOMException` from any window. */
export function isError(value: unknown): value is Error {
	if (!isObjectRecord(value)) return false;
	if (value instanceof Error) return true;
	const tag = Object.prototype.toString.call(value);
	// Only a DOMException has its tag in a field, so data cannot pass as an error.
	return Symbol.toStringTag in value
		? tag === "[object DOMException]" && !isPlainObject(value)
		: tag === "[object Error]";
}

/** Recognizes a regular expression from any window. */
export function isRegExp(value: unknown): value is RegExp {
	return (
		isObjectRecord(value) &&
		!(Symbol.toStringTag in value) &&
		Object.prototype.toString.call(value) === "[object RegExp]"
	);
}

const knownPromises = new WeakSet<object>();

/**
 * Recognizes a promise from any window, and from a library that replaces
 * `Promise`, such as zone.js. Its rejection then counts as handled in this
 * window, because the other one gets it.
 */
export function isPromise(value: unknown): value is Promise<unknown> {
	if (!isObjectRecord(value)) return false;
	if (knownPromises.has(value)) return true;
	if (
		Object.prototype.toString.call(value) !== "[object Promise]" ||
		typeof value.then !== "function"
	)
		return false;
	knownPromises.add(value);
	Promise.resolve(value).then(undefined, () => undefined);
	return true;
}

/**
 * Whether an object crosses as a marker of its own: a `Date`, an error, a
 * promise or a regular expression. One call for all four, because the engine
 * inlines the checks here but not in the codec's larger functions.
 * @internal
 */
export function hasMarker(value: object): boolean {
	return isDate(value) || isError(value) || isPromise(value) || isRegExp(value);
}

/**
 * A Date's exact ISO time, or `null` for an invalid one. It never calls
 * `toJSON()`, because some sites replace that method to write local time.
 */
export function dateToIso(value: Date): string | null {
	return Number.isNaN(Date.prototype.getTime.call(value))
		? null
		: Date.prototype.toISOString.call(value);
}

/**
 * Recognizes another site's window or location, open or closed. It refuses this
 * read with a `SecurityError`, which leaves the fields of other objects unread.
 */
export function isCrossOriginObject(value: object): boolean {
	try {
		void ("toJSON" in value);
		return false;
	} catch (error) {
		// Any other error comes from the app's own Proxy and reaches the app when
		// its value is read.
		return (error as { name?: unknown } | null)?.name === "SecurityError";
	}
}

/** Whether a value is an object of any class, an array included. */
export function isObjectRecord(
	value: unknown,
): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

/** Whether a value is an object of any class other than an array. */
export function isNonArrayObject(
	value: unknown,
): value is Record<string, unknown> {
	return isObjectRecord(value) && !Array.isArray(value);
}

/** Recognizes ordinary and null-prototype records without admitting class instances. */
export function isPlainObject(
	value: unknown,
): value is Record<string, unknown> {
	if (!isNonArrayObject(value)) return false;
	const prototype = Object.getPrototypeOf(value);
	if (prototype === Object.prototype) return true;
	// Another site's window shows no prototype either.
	if (prototype === null) return !isCrossOriginObject(value);
	if (Object.getPrototypeOf(prototype) !== null) return false;
	const constructorDescriptor = Object.getOwnPropertyDescriptor(
		prototype,
		"constructor",
	);
	return (
		constructorDescriptor !== undefined &&
		"value" in constructorDescriptor &&
		typeof constructorDescriptor.value === "function" &&
		constructorDescriptor.value.prototype === prototype &&
		Function.prototype.toString.call(constructorDescriptor.value) ===
			objectConstructorSource
	);
}
