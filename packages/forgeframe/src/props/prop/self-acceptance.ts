/**
 * @packageDocumentation
 * How normalization learns that a `prop.*` schema accepts its own output.
 *
 * @remarks
 * Normalization must not import `PropSchema`: a page that only calls
 * `initHost()`, or that uses another schema library, would then download the
 * schema classes to ask whether a schema is one.
 */

/**
 * The part of `PropSchema` that normalization uses. A schema of another copy
 * of ForgeFrame is no instance of it, because its doubts count in that copy.
 * @internal
 */
export abstract class QuickSchema {
	/**
	 * Whether validating a value, which can be absent, would return it unchanged:
	 * `false` when it would be rejected, `undefined` when only validating can tell.
	 * @internal
	 */
	abstract _accepts(value: unknown): boolean | undefined;

	/**
	 * Whether an app replaced the schema's `~standard.validate`, for example with
	 * a stricter one or a spy. Only that function then tells what is valid, as
	 * with another library's schema.
	 * @internal
	 */
	abstract _isReplaced(): boolean;
}

/**
 * How often a schema returned an output it might not accept again. While the
 * count stands still, every output is self-accepting by construction.
 */
let doubts = 0;

/** Records an output that needs a second validation. @internal */
export function doubtOutput(): void {
	doubts++;
}

/** How often {@link doubtOutput} has run. @internal */
export const countDoubts = (): number => doubts;
