import type { EventType } from "./types/events";

/**
 * A rendering context: an iframe or a popup window.
 *
 * @remarks
 * The context determines how the host window is created and managed.
 *
 * @public
 */
export type ContextType = "iframe" | "popup";

/**
 * Rendering context names used internally.
 * @internal
 */
export const CONTEXT = {
	IFRAME: "iframe",
	POPUP: "popup",
} as const;
// Checked apart from the declaration, which keeps its type declarable.
CONTEXT satisfies Record<string, ContextType>;

/**
 * Consumer lifecycle event names used internally; `EventType` is the public
 * union.
 * @internal
 */
export const EVENT = {
	RENDER: "render",
	PRERENDER: "prerender",
	PRERENDERED: "prerendered",
	RENDERED: "rendered",
	ERROR: "error",
	CLOSE: "close",
	CLOSED: "closed",
	PROPS: "props",
	RESIZE: "resize",
	FOCUS: "focus",
	EXPORTS: "exports",
	CACHED: "cached",
	RESTORED: "restored",
} as const;
EVENT satisfies Record<string, EventType>;

/**
 * Internal message types for the cross-domain communication protocol.
 * @internal
 */
export const MESSAGE_TYPE = {
	REQUEST: "request",
	RESPONSE: "response",
} as const;

export * as MESSAGE_NAME from "./message-names";

/**
 * Stable wire protocol version for consumer-host bootstrap payloads.
 *
 * @remarks
 * A missing protocol or protocol 1 identifies ForgeFrame 0.x, protocol 2
 * identifies 1.x, protocol 3 identifies 2.x, and protocol 4 identifies 3.x.
 * Hosts accept only this version. Every 3.x release keeps protocol 4.
 *
 * @internal
 */
export const PROTOCOL_VERSION = 4;

/**
 * Window name prefix for identifying ForgeFrame host windows.
 *
 * @remarks
 * This prefix is prepended to the base64-encoded payload in `window.name`
 * to identify windows created by ForgeFrame.
 *
 * @internal
 */
export const WINDOW_NAME_PREFIX = "__forgeframe__";

/** Injected by the build and the test tooling. */
declare const __FORGEFRAME_VERSION__: string;

/**
 * Current library version.
 * @public
 */
export const VERSION: string = __FORGEFRAME_VERSION__;
