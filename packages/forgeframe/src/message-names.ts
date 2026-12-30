/**
 * @packageDocumentation
 * Message names for the consumer-host communication protocol, used as
 * `MESSAGE_NAME.*` through `constants.ts`.
 *
 * @remarks
 * These are the internal message identifiers used by the postMessage protocol.
 * Each one is its own export, so the bundler can shorten the names. An object
 * would ship every key and a property lookup at each use.
 */

/** Request current props after verifying the loaded host's source and origin. @internal */
export const BOOTSTRAP = "forgeframe_bootstrap";

/** Host initialization complete. @internal */
export const INIT = "forgeframe_init";

/** Props update from consumer to host. @internal */
export const PROPS = "forgeframe_props";

/** Close request from host. @internal */
export const CLOSE = "forgeframe_close";

/** Resize request from host. @internal */
export const RESIZE = "forgeframe_resize";

/** Focus request from host. @internal */
export const FOCUS = "forgeframe_focus";

/** Show request from host. @internal */
export const SHOW = "forgeframe_show";

/** Hide request from host. @internal */
export const HIDE = "forgeframe_hide";

/** Error report from host. @internal */
export const ERROR = "forgeframe_error";

/** Data export from host to consumer. @internal */
export const EXPORT = "forgeframe_export";

/** Cross-domain function call. @internal */
export const CALL = "forgeframe_call";

/** Reports that functions received in calls were collected. @internal */
export const RELEASE = "forgeframe_release";

/** Relayed peer export method call. @internal */
export const PEER_CALL = "forgeframe_peer_call";

/** Peer discovery request; the wire name keeps its protocol 3 spelling. @internal */
export const GET_PEERS = "forgeframe_get_siblings";

/** One-way notice that the browser shows a page again that it had kept. @internal */
export const RESTORED = "forgeframe_restored";

/** One-way notice that the host runtime was destroyed. @internal */
export const TEARDOWN = "forgeframe_teardown";
