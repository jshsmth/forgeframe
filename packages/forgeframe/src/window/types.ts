/**
 * Internal window/bootstrap wire contracts.
 */

import type { ContextType } from "../constants";
import type { SerializedProps } from "../props/types";

/**
 * Channel metadata encoded in window.name. Props arrive only through the
 * verified bootstrap, so the payload never carries them.
 *
 * @internal
 */
export interface WindowNamePayload {
	/** Consumer component instance UID */
	uid: string;
	/** Component tag name */
	tag: string;
	/** Stable ForgeFrame wire protocol version */
	protocolVersion: number;
	/** Rendering context */
	context: ContextType;
	/** Consumer window origin; the wire field keeps its protocol 3 name */
	consumerDomain: string;
}

/**
 * The consumer's BOOTSTRAP response, delivered only over verified messaging.
 * Its release fields come from another version, so their types are unchecked.
 * @internal
 */
export interface HostBootstrapData {
	props: SerializedProps;
	/** The consumer's package version */
	version?: unknown;
	/** The optional features the consumer supports */
	features?: unknown;
}
