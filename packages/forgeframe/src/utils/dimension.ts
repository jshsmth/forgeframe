import { ForgeFrameError } from "../errors";
import type { Dimensions } from "../types/utility";
import { assertKnownOptions } from "./known-options";

const SIDES = ["width", "height"] as const;

/**
 * Rejects a size that could not be applied, such as `NaN` from a measurement or
 * a misspelled side. Check it where the page passes it, never where a message
 * arrives: a later release may send more fields.
 *
 * @param subject - The public call or option, for the message
 * @throws ForgeFrameError `VALIDATION`
 *
 * @internal
 */
export function assertDimensions(
	subject: string,
	dimensions: unknown,
): asserts dimensions is Dimensions {
	if (
		typeof dimensions !== "object" ||
		dimensions === null ||
		Array.isArray(dimensions)
	)
		throw new ForgeFrameError(
			"VALIDATION",
			`${subject} must be an object with width and height`,
		);
	assertKnownOptions(subject, dimensions, SIDES);
	for (const side of SIDES) {
		const value = (dimensions as Record<string, unknown>)[side];
		if (
			value !== undefined &&
			typeof value !== "string" &&
			!Number.isFinite(value)
		)
			throw new ForgeFrameError(
				"VALIDATION",
				`${subject} ${side} must be a CSS string or a finite number`,
			);
	}
}

/**
 * Normalizes a dimension value to a CSS-compatible string.
 *
 * @remarks
 * Numeric values are converted to pixel strings (e.g., `400` becomes `'400px'`).
 * String values are returned as-is, allowing for units like `'100%'` or `'auto'`.
 * Undefined values fill the container (`'100%'`).
 *
 * @param value - The dimension value (number for pixels, string with units, or undefined)
 * @returns A CSS-compatible dimension string
 *
 * @internal
 */
export function normalizeDimensionToCSS(
	value: string | number | undefined,
): string {
	if (value === undefined) return "100%";
	if (typeof value === "number") return `${value}px`;
	return value;
}

/**
 * Sizes an element inside a wrapper that already has the same dimensions.
 *
 * @remarks
 * A percentage in the wrapper's size is a share of the mount. Repeated inside
 * the wrapper it would be a share of that share, so it becomes `'100%'`. Other
 * values mean the same in both places and stay as they are.
 *
 * @param dimensions - The dimensions the wrapper has
 * @returns The dimensions for an element that fills the wrapper
 *
 * @internal
 */
export function dimensionsInsideWrapper(dimensions: Dimensions): Dimensions {
	const inside = { ...dimensions };
	for (const side of SIDES) {
		const value = inside[side];
		if (typeof value === "string" && value.includes("%")) inside[side] = "100%";
	}
	return inside;
}

/**
 * Normalizes a dimension value to a numeric pixel value.
 *
 * @remarks
 * This function is useful for popup window APIs that require numeric values.
 * Numeric strings and `px` strings are truncated to integer pixels.
 * Undefined, nonfinite, or nonpixel values return the fallback.
 *
 * @param value - The dimension value to normalize
 * @param fallback - The fallback value to use if normalization fails
 * @returns A numeric pixel value
 *
 * @internal
 */
export function normalizeDimensionToNumber(
	value: string | number | undefined,
	fallback: number,
): number {
	if (value === undefined) return fallback;
	if (typeof value === "number")
		return Number.isFinite(value) ? value : fallback;

	const pixels = value.trim();
	if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:px)?$/i.test(pixels)) return fallback;
	const parsed = Number.parseFloat(pixels);
	return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback;
}
