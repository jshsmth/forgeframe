/**
 * @packageDocumentation
 * The one error class ForgeFrame raises, and its codes. Policy tests a code
 * only with `hasErrorCode()`. Codes cross windows only through
 * `communication/wire-error.ts`.
 */

import { isInstance } from "./utils/error";

/**
 * What kind of failure a {@link ForgeFrameError} reports.
 *
 * @remarks
 * - `POPUP_BLOCKED`: the browser refused to open the popup.
 * - `INIT_TIMEOUT`: the initial handshake did not complete in time. When the
 *   host reported why it failed, `cause` holds that reason.
 * - `VALIDATION`: invalid options, props, arguments or calls, and values
 *   that cannot cross windows, such as a `BigInt` or a cycle.
 * - `VERSION_MISMATCH`: the other window runs a ForgeFrame version that cannot
 *   talk to this one, such as a 2.x consumer, or a request this version does
 *   not know.
 * - `ORIGIN_REJECTED`: a trust policy refused an origin or a window.
 * - `CANCELLED`: the consumer's own `close()` interrupted `render()`.
 * - `CLOSED`: the instance, the host or the other window is gone or no longer
 *   answering.
 * - `CAPACITY`: a callback or payload size limit was reached.
 *
 * @public
 */
export type ForgeFrameErrorCode =
	| "POPUP_BLOCKED"
	| "INIT_TIMEOUT"
	| "VALIDATION"
	| "VERSION_MISMATCH"
	| "ORIGIN_REJECTED"
	| "CANCELLED"
	| "CLOSED"
	| "CAPACITY";

/**
 * An error ForgeFrame raised, with a `code` to branch on.
 *
 * @remarks
 * The `message` is for people and may change in any release; branch on
 * `code`. Minor releases may add codes, so keep a `default` branch. The other
 * window can run a later release, so `code` can also be one that this version's
 * types do not list. The standard `cause` holds the underlying
 * failure, when there is one. Errors thrown by your own templates and URL
 * functions reach you unchanged. A remote callback that throws arrives as a
 * plain `Error` with its message, and its name and code in `cause`.
 *
 * @example
 * ```typescript
 * try {
 *   await instance.render('#container', 'popup');
 * } catch (error) {
 *   if (error instanceof ForgeFrameError && error.code === 'POPUP_BLOCKED') {
 *     showAllowPopupsHint();
 *   }
 * }
 * ```
 *
 * @public
 */
export class ForgeFrameError extends Error {
	/** What kind of failure this is. */
	readonly code: ForgeFrameErrorCode;

	/**
	 * @param code - What kind of failure this is
	 * @param message - A description for people; not a contract
	 * @param options - `cause`, the underlying failure
	 */
	constructor(
		code: ForgeFrameErrorCode,
		message: string,
		options?: { cause?: unknown },
	) {
		super(message, options);
		this.name = "ForgeFrameError";
		this.code = code;
	}
}

/** Whether an error is a {@link ForgeFrameError} with the given code. @internal */
export function hasErrorCode(
	error: unknown,
	code: ForgeFrameErrorCode,
): boolean {
	return isInstance(error, ForgeFrameError) && error.code === code;
}
