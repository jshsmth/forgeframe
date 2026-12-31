/**
 * @packageDocumentation
 * Message types of the cross-domain protocol, used as `MESSAGE_TYPE.*` through
 * `constants.ts`. Each one is its own export, for the reason given in
 * `message-names.ts`.
 */

/** A message that asks for something. @internal */
export const REQUEST = "request";

/** The answer to a request. @internal */
export const RESPONSE = "response";
