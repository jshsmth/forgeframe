/**
 * @packageDocumentation
 * The version and optional features two windows tell each other when they
 * connect.
 *
 * @remarks
 * Both travel in the verified BOOTSTRAP request and response, and in the notice
 * of a popup page that is shown again, never in `window.name`. Every 3.x
 * release speaks the same protocol, so a feature that a later release adds to
 * the messages gets a name here, and a window uses it only when the other
 * window lists it. A release ignores what it does not know, so reading a
 * handshake never fails.
 */

import { VERSION } from "../constants";
import { ForgeFrameError } from "../errors";

/** The optional features this version supports. 3.0 has none. */
const SUPPORTED_FEATURES: readonly string[] = [];

/** What each window adds to its BOOTSTRAP message. @internal */
export interface ReleaseData {
	version: string;
	features: readonly string[];
}

/** What a host page sends when it connects and when it is shown again. @internal */
export interface HostSession extends ReleaseData {
	/** Identifies the page, because a window can show several, one after another. */
	sessionId: string;
}

/** What this window tells the other one. @internal */
export const LOCAL_RELEASE: ReleaseData = {
	version: VERSION,
	features: SUPPORTED_FEATURES,
};

/**
 * The ForgeFrame release at the other end of one session.
 *
 * @remarks
 * Nothing in 3.0 asks for a feature, because it has none. The reader ships with
 * the handshake so that the first feature only has to add its name and call
 * {@link requireFeature}, which is no method so that a bundle leaves it out
 * until then.
 *
 * @internal
 */
export class RemoteRelease {
	/** The other window's package version, or `undefined` when it sent none. */
	readonly version: string | undefined;
	/** What the other window listed, which can be anything. */
	readonly features: readonly unknown[];

	/** @param data - The other window's BOOTSTRAP message, as received */
	constructor(data?: { version?: unknown; features?: unknown } | null) {
		const { version, features } = data ?? {};
		this.version =
			typeof version === "string" && version !== "" ? version : undefined;
		this.features = Array.isArray(features) ? features : [];
	}
}

/** Whether the other window listed an optional feature. @internal */
export function supportsFeature(
	release: RemoteRelease,
	feature: string,
): boolean {
	return release.features.includes(feature);
}

/**
 * Checks a feature before anything that needs it is registered or sent.
 * @throws ForgeFrameError `VERSION_MISMATCH` when the other window lacks it
 * @internal
 */
export function requireFeature(release: RemoteRelease, feature: string): void {
	if (supportsFeature(release, feature)) return;
	throw new ForgeFrameError(
		"VERSION_MISMATCH",
		`The other window does not support "${feature}": it runs ForgeFrame ${release.version ?? "(unknown version)"}, and this window runs ${VERSION}. Upgrade the older one.`,
	);
}
