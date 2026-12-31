/**
 * @packageDocumentation
 * `getPeerInstances()` argument policy.
 *
 * @remarks
 * Pure checks of the options a host passes before anything is sent, kept
 * apart from the transport like `init-host-arguments.ts`.
 */

import { ForgeFrameError } from "../../errors";
import type { GetPeerInstancesOptions } from "../../types/runtime";
import { assertKnownOptions } from "../../utils/known-options";
import { hasOwnDeclaredField } from "../../utils/own-field";
import { isNonArrayObject } from "../../utils/realm-values";

/**
 * Checks `getPeerInstances()` options before anything is sent, so a renamed
 * or mistyped option rejects instead of silently narrowing discovery.
 * @throws {@link ForgeFrameError} `VALIDATION` naming the option
 * @internal
 */
export function assertPeerInstancesOptions(options: unknown): void {
	if (options === undefined) return;
	if (!isNonArrayObject(options)) {
		throw new ForgeFrameError(
			"VALIDATION",
			"getPeerInstances() options must be an object",
		);
	}
	if (hasOwnDeclaredField(options, "anyConsumer")) {
		throw new ForgeFrameError(
			"VALIDATION",
			'getPeerInstances() option "anyConsumer" was renamed. Use { allTags: true } to include other component tags.',
		);
	}
	assertKnownOptions("getPeerInstances()", options, ["allTags"]);
	const { allTags } = options as GetPeerInstancesOptions;
	if (allTags !== undefined && typeof allTags !== "boolean") {
		throw new ForgeFrameError(
			"VALIDATION",
			"getPeerInstances() allTags must be a boolean",
		);
	}
}
