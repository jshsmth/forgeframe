/**
 * @packageDocumentation
 * Message protocol for ForgeFrame communication.
 *
 * @remarks
 * This module defines the message format and serialization for cross-domain
 * communication. Messages are prefixed to identify ForgeFrame traffic.
 */

import { MESSAGE_TYPE } from "../constants";
import { wireErrorCode } from "../errors";
import { stringifyForWire } from "../utils/json";
import type { Message } from "./types";

/**
 * Protocol prefix to identify ForgeFrame messages.
 * @internal
 */
export const PROTOCOL_PREFIX = "forgeframe:";

/**
 * Serializes a message for postMessage transmission.
 *
 * @param message - The message to serialize
 * @returns JSON string prefixed with the protocol identifier
 * @throws ForgeFrameError `VALIDATION`, with the encoder's error as `cause`,
 * for a value JSON cannot encode, such as a `BigInt` or a cycle
 *
 * @internal
 */
export function serializeMessage(message: Message): string {
	return (
		PROTOCOL_PREFIX + stringifyForWire(message, `the "${message.name}" message`)
	);
}

/**
 * Deserializes a message from postMessage data.
 *
 * @param data - The raw data received from postMessage
 * @param encodedUid - A channel UID as JSON text, without its quotes. Data that
 * does not contain it is dropped unparsed; a match can still come from the
 * payload, so the caller checks the parsed `source.uid`
 * @returns The parsed message, or null if not a valid ForgeFrame message
 *
 * @internal
 */
export function deserializeMessage(
	data: unknown,
	encodedUid = "",
): Message | null {
	if (typeof data !== "string") return null;
	if (!data.startsWith(PROTOCOL_PREFIX)) return null;
	if (!data.includes(encodedUid)) return null;

	try {
		const json = data.slice(PROTOCOL_PREFIX.length);
		const message = JSON.parse(json) as Message;

		if (
			!message ||
			typeof message !== "object" ||
			Array.isArray(message) ||
			typeof message.id !== "string" ||
			!message.id ||
			(message.type !== MESSAGE_TYPE.REQUEST &&
				message.type !== MESSAGE_TYPE.RESPONSE) ||
			typeof message.name !== "string" ||
			!message.name ||
			!message.source ||
			typeof message.source !== "object" ||
			Array.isArray(message.source) ||
			typeof message.source.uid !== "string" ||
			!message.source.uid ||
			typeof message.source.domain !== "string" ||
			!message.source.domain ||
			(message.error !== undefined &&
				(!message.error ||
					typeof message.error !== "object" ||
					Array.isArray(message.error) ||
					typeof message.error.message !== "string" ||
					(message.error.code !== undefined &&
						typeof message.error.code !== "string")))
		) {
			return null;
		}

		return message;
	} catch {
		return null;
	}
}

/**
 * Creates a request message.
 *
 * @param id - Unique message identifier
 * @param name - Message name/type
 * @param data - Message payload
 * @param source - Source metadata containing the shared component channel UID and sender origin (the wire field keeps the name `domain`)
 * @returns A formatted request message
 *
 * @internal
 */
export function createRequestMessage(
	id: string,
	name: string,
	data: unknown,
	source: { uid: string; domain: string },
): Message {
	return {
		id,
		type: MESSAGE_TYPE.REQUEST,
		name,
		data,
		source,
	};
}

/**
 * Reads an error's message as text. User code can leave `message` undefined or
 * assign any value to it, and the receiver drops a response without text.
 */
function errorMessageText(error: Error): string {
	const message: unknown = error.message;
	if (typeof message === "string") return message;
	try {
		return String(message ?? "Unknown error");
	} catch {
		return "Unknown error";
	}
}

/**
 * Creates a response message.
 *
 * @param requestId - The ID of the request being responded to
 * @param data - Response payload
 * @param source - Source metadata containing the shared component channel UID and sender origin (the wire field keeps the name `domain`)
 * @param error - Optional error if the request failed
 * @returns A formatted response message
 *
 * @internal
 */
export function createResponseMessage(
	requestId: string,
	data: unknown,
	source: { uid: string; domain: string },
	error?: Error,
): Message {
	return {
		id: requestId,
		type: MESSAGE_TYPE.RESPONSE,
		name: "response",
		data,
		source,
		error: error
			? {
					message: errorMessageText(error),
					code: wireErrorCode(error),
				}
			: undefined,
	};
}
