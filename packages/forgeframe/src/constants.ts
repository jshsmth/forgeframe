/**
 * A rendering context: an iframe or a popup window.
 *
 * @remarks
 * The context determines how the host window is created and managed.
 *
 * @public
 */
export type ContextType = "iframe" | "popup";

// Names used internally, each as a constant of its own.
export * as CONTEXT from "./context-names";
export * as EVENT from "./event-names";
export * as MESSAGE_NAME from "./message-names";
export * as MESSAGE_TYPE from "./message-types";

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
