const objectConstructorSource = Function.prototype.toString.call(Object);

/** Recognizes the Date internal brand across realms, including invalid dates. */
export function isDate(value: unknown): value is Date {
	if (typeof value !== "object" || value === null) return false;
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

/**
 * A Date's exact ISO time, or `null` for an invalid one. It never calls
 * `toJSON()`, because some sites replace that method to write local time.
 */
export function dateToIso(value: Date): string | null {
	return Number.isNaN(Date.prototype.getTime.call(value))
		? null
		: Date.prototype.toISOString.call(value);
}

/** Recognizes ordinary and null-prototype records without admitting class instances. */
export function isPlainObject(
	value: unknown,
): value is Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value))
		return false;
	const prototype = Object.getPrototypeOf(value);
	if (prototype === null || prototype === Object.prototype) return true;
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
