/**
 * @packageDocumentation
 * Host-side consumer window and origin verification helpers.
 *
 * @remarks
 * This internal module resolves the consumer window and reads the consumer
 * origin when the browser exposes it, then passes that observation to the
 * pure policy in `consumer-origin-policy.ts` to select the messaging target.
 */

import type { OriginMatcher } from "../../types/utility";
import { getConsumer, getOpener, getOrigin } from "../../window/helpers";
import { validateMessagingConsumerContext } from "./consumer-origin-policy";

/** The parent or opener window, or `null` when this window has no consumer. */
export function resolveConsumerWindow(): Window | null {
	return getConsumer(window) ?? getOpener(window);
}

/**
 * Selects an exact messaging target origin and checks it against the
 * allowlist; the bootstrap response verifies it. A directly readable consumer
 * origin wins over the payload's claimed origin.
 */
export function resolveMessagingConsumerContext(options: {
	consumerWindow: Window;
	claimedConsumerOrigin: string;
	consumerOrigins: OriginMatcher;
	tag: string;
}): string {
	// `document.referrer` is not evidence: it names the page that started the
	// host navigation, which need not be the parent or opener window.
	const consumerOrigin =
		getOrigin(options.consumerWindow) || options.claimedConsumerOrigin;
	return validateMessagingConsumerContext(
		consumerOrigin,
		options.consumerOrigins,
		options.tag,
	);
}
