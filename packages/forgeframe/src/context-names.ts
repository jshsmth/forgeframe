/**
 * @packageDocumentation
 * Rendering context names, used as `CONTEXT.*` through `constants.ts`.
 * `ContextType` is the public union. Each name is its own export, for the
 * reason given in `message-names.ts`.
 */

/** The host runs in an iframe. @internal */
export const IFRAME = "iframe";

/** The host runs in a popup window. @internal */
export const POPUP = "popup";
