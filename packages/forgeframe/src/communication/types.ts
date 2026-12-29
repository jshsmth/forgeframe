/**
 * Internal communication wire contracts.
 */

/**
 * Generic function type for cross-domain callable functions.
 * @internal
 */
export type CallableFunction = (
	...args: unknown[]
) => unknown | Promise<unknown>;

/**
 * Serialized function reference for cross-domain calls.
 *
 * @internal
 */
export interface FunctionRef {
	/** Type marker; see `utils/wire-value.ts` */
	__forgeframe_wire_type__: "function";
	/** Unique function ID */
	id: string;
	/** Function name for debugging */
	name: string;
}

/**
 * Cross-domain message structure.
 *
 * @internal
 */
export interface Message {
	/** Unique message ID */
	id: string;
	/** Message type */
	type: "request" | "response";
	/** Message name/action */
	name: string;
	/** Message payload */
	data?: unknown;
	/** Error information (for error responses) */
	error?:
		| {
				message: string;
				/**
				 * The `ForgeFrameErrorCode` of an error ForgeFrame raised. Absent for
				 * errors thrown by application code, such as a remote callback.
				 */
				code?: string | undefined;
		  }
		| undefined;
	/**
	 * Message source metadata.
	 *
	 * @remarks
	 * `uid` is the logical component channel shared by the consumer and host.
	 * `domain` is the sender's declared origin; receivers use `MessageEvent.origin`
	 * for trust decisions.
	 */
	source: {
		uid: string;
		domain: string;
	};
}
