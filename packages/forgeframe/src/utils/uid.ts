/**
 * Generates a unique identifier by combining a timestamp with a random string.
 *
 * @remarks
 * This combination provides both temporal ordering and collision resistance.
 *
 * @internal
 */
export function generateUID(): string {
	const timestamp = Date.now().toString(36);
	return `${timestamp}_${generateShortUID()}`;
}

/**
 * Generates a short unique identifier: 64 bits from the platform CSPRNG as 14
 * base-36 digits, without the timestamp of {@link generateUID}.
 *
 * @remarks
 * Session, message and callback ids are not secrets, since origin and source
 * checks guard every message, but unpredictable ids keep a forged message from
 * guessing a live one.
 *
 * @internal
 */
export function generateShortUID(): string {
	const [high = 0, low = 0] = crypto.getRandomValues(new Uint32Array(2));
	// Each 32-bit word fills 7 base-36 digits, so the halves never run together.
	return high.toString(36).padStart(7, "0") + low.toString(36).padStart(7, "0");
}
