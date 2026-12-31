/**
 * @packageDocumentation
 * Call checks declared with `prop.function({ args, returns })`.
 *
 * @remarks
 * The checks belong to a schema in the local component definition. The function
 * bridge finds them there, by a function's position in the props or exports,
 * and never in a message.
 */

import { ForgeFrameError } from "../errors";
import { normalizeValue } from "./normalize";
import { isStandardSchema, type StandardSchemaV1 } from "./schema";

/** The schemas `prop.function()` accepts, before their types are inferred. @internal */
export interface FunctionSchemas {
	args: readonly StandardSchemaV1[];
	returns?: StandardSchemaV1 | undefined;
}

/** Plain JavaScript callers see only this error, so it names both replacements. */
const MISSING_ARGS_ERROR =
	"prop.function() needs an args list. To check calls, use prop.function({ args: [...schemas], returns: schema }), with args: [] for no arguments. To accept any call without checks, use prop.function.unchecked().";

/**
 * Checks one declared function's calls. Clones of a schema share the instance,
 * which also identifies the declaration a bridged function was sent under.
 * @internal
 */
export class FunctionChecks {
	/** The schema of each argument. */
	readonly args: readonly StandardSchemaV1[];
	/** The schema of the result, if the callback gives one. */
	readonly returns: StandardSchemaV1 | undefined;

	constructor(schemas: Partial<FunctionSchemas> = {}) {
		const { args, returns, ...unknown } = schemas;
		const hasUnknown = Object.keys(unknown).length > 0;
		if (args === undefined && !hasUnknown)
			throw new ForgeFrameError("VALIDATION", MISSING_ARGS_ERROR);
		if (
			hasUnknown ||
			!(Array.isArray(args) && [...args].every(isStandardSchema)) ||
			(returns !== undefined && !isStandardSchema(returns))
		)
			throw new ForgeFrameError(
				"VALIDATION",
				"prop.function() takes { args: [...schemas], returns: schema }",
			);
		if ((returns as ChecksSource | undefined)?._isAwaited)
			throw new ForgeFrameError(
				"VALIDATION",
				"A promise is awaited before its value is checked, so use the schema of the value instead of prop.promise()",
			);
		this.args = [...args];
		this.returns = returns;
	}

	/**
	 * Returns the arguments as their schemas output them.
	 * An extra `undefined` counts as omitted, because it does not cross windows.
	 * @throws ForgeFrameError `VALIDATION` for a bad, missing or extra argument
	 */
	checkArguments(args: unknown[]): unknown[] {
		if (args.slice(this.args.length).some((arg) => arg !== undefined))
			throw new ForgeFrameError(
				"VALIDATION",
				`Validation failed: Expected at most ${this.args.length} arguments, got ${args.length}`,
			);
		return this.args.map((schema, index) =>
			normalizeValue(schema, args[index], `args.${index}`),
		);
	}

	/**
	 * What the window that owns the function sends back: a callback without a
	 * `returns` schema gives no result, so its value never leaves the window.
	 */
	resultToSend(result: unknown): unknown {
		return this.returns && result;
	}

	/**
	 * Returns the result as its schema outputs it, or `undefined` without a
	 * schema, whatever the other window sent.
	 * @throws ForgeFrameError `VALIDATION` for a bad result
	 */
	checkResult(result: unknown): unknown {
		return this.returns && normalizeValue(this.returns, result, "result");
	}
}

/** What `prop.*` schemas expose to find call checks; other libraries' have none. */
interface ChecksSource {
	_functionChecks?: FunctionChecks | undefined;
	/** Set for a promise, which never arrives where its value is awaited. */
	_isAwaited?: boolean | undefined;
	/** The schema of every item, in arrays and records. */
	_item?: StandardSchemaV1 | undefined;
	/** The schema of each field or position, in objects and tuples. */
	_fields?: Record<string, StandardSchemaV1 | undefined>;
}

/** The call checks a function at this schema's position must pass. @internal */
export function getFunctionChecks(
	schema: StandardSchemaV1 | undefined,
): FunctionChecks | undefined {
	return (schema as ChecksSource | undefined)?._functionChecks;
}

/**
 * The schema of one field or item of a `prop.*` container. An inherited name
 * such as `constructor` can read a value that is not a schema, which has no
 * call checks either.
 * @internal
 */
export function getNestedSchema(
	schema: StandardSchemaV1 | undefined,
	key: string | number,
): StandardSchemaV1 | undefined {
	const source = schema as ChecksSource | undefined;
	return source?._item ?? source?._fields?.[key];
}

/** Whether a schema is, or contains, a function with call checks. @internal */
export function containsFunctionChecks(
	schema: StandardSchemaV1 | undefined,
): boolean {
	if (!schema) return false;
	const { _item, _fields = { _item } } = schema as ChecksSource;
	return (
		getFunctionChecks(schema) !== undefined ||
		Object.values(_fields).some(containsFunctionChecks)
	);
}
