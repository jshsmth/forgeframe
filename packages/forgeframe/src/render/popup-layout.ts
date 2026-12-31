import { ForgeFrameError } from "../errors";
import type { PopupFeatures } from "../types/utility";
import { assertKnownOptions } from "../utils/known-options";
import { hasOwnDeclaredField } from "../utils/own-field";
import { isNonArrayObject } from "../utils/realm-values";

/** Browser observations needed to centre a popup. @internal */
export interface PopupScreen {
	screenX: number;
	screenY: number;
	outerWidth: number;
	outerHeight: number;
}

const FEATURE_NAMES = ["left", "top"] as const satisfies ReadonlyArray<
	keyof PopupFeatures
>;

/**
 * Checks `popupFeatures`, or what its function returned.
 *
 * @throws ForgeFrameError `VALIDATION`
 * @internal
 */
export function assertPopupFeatures(
	features: unknown,
): asserts features is PopupFeatures {
	const subject = "create() popupFeatures";
	if (!isNonArrayObject(features)) {
		throw new ForgeFrameError(
			"VALIDATION",
			`${subject} must be an object, such as { left: 100, top: 50 }, or a function that returns one`,
		);
	}
	for (const name of ["noopener", "noreferrer"]) {
		if (hasOwnDeclaredField(features, name)) {
			throw new ForgeFrameError(
				"VALIDATION",
				`${subject} cannot have "${name}": the popup could not reach this page, and this page could not reach the popup`,
			);
		}
	}
	assertKnownOptions(
		subject,
		features,
		FEATURE_NAMES,
		" It takes left and top; set the size with dimensions.",
	);
	for (const name of FEATURE_NAMES) {
		const value = features[name];
		if (value !== undefined && !Number.isFinite(value)) {
			throw new ForgeFrameError(
				"VALIDATION",
				`${subject}: ${name} must be a finite number of pixels`,
			);
		}
	}
}

/**
 * Places a popup, centering a side without a position within the supplied
 * outer-window bounds, and rounds the position down.
 * Dimensions and screen observations use CSS pixels; the feature string requests
 * a visible location bar along with resizing and scrolling.
 * @internal
 */
export function buildPopupFeatures(
	width: number,
	height: number,
	screen: PopupScreen,
	position: PopupFeatures = {},
): string {
	const left = Math.floor(
		position.left ?? screen.screenX + (screen.outerWidth - width) / 2,
	);
	const top = Math.floor(
		position.top ?? screen.screenY + (screen.outerHeight - height) / 2,
	);
	return [
		`width=${width}`,
		`height=${height}`,
		`left=${left}`,
		`top=${top}`,
		"menubar=no",
		"toolbar=no",
		"location=yes",
		"status=no",
		"resizable=yes",
		"scrollbars=yes",
	].join(",");
}

/**
 * Calculates the next close-poll delay, capped at `maximum`.
 * `current` and `maximum` are milliseconds; the caller owns scheduling.
 * @internal
 */
export function nextPopupPollInterval(
	current: number,
	multiplier: number,
	maximum: number,
): number {
	return Math.min(current * multiplier, maximum);
}
