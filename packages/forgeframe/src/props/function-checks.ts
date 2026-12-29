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
	args?: readonly StandardSchemaV1[] | undefined;
	returns?: StandardSchemaV1 | undefined;
}

/**
 * Checks one declared function's calls. Clones of a schema share the instance,
 * which also identifies the declaration a bridged function was sent under.
 * @internal
 */
export class FunctionChecks {
	private readonly args: readonly StandardSchemaV1[] | undefined;
	private readonly returns: StandardSchemaV1 | undefined;

	constructor(schemas: FunctionSchemas) {
		const { args, returns, ...unknown } = schemas;
		if (
			Object.keys(unknown).length > 0 ||
			(args !== undefined &&
				!(Array.isArray(args) && [...args].every(isStandardSchema))) ||
			(returns !== undefined && !isStandardSchema(returns))
		)
			throw new ForgeFrameError(
				"VALIDATION",
				"prop.function() takes { args: [...schemas], returns: schema }",
			);
		this.args = args && [...args];
		this.returns = returns;
	}

	/**
	 * Removes trailing `undefined` arguments, which JSON would turn into `null`,
	 * from the caller's own array.
	 */
	trimArguments(args: unknown[]): unknown[] {
		while (this.args && args.length > 0 && args.at(-1) === undefined)
			args.pop();
		return args;
	}

	/**
	 * Returns the received arguments as their schemas output them.
	 * @throws ForgeFrameError `VALIDATION` for a bad, missing or extra argument
	 */
	checkArguments(args: unknown[]): unknown[] {
		if (!this.args) return args;
		if (args.length > this.args.length)
			throw new ForgeFrameError(
				"VALIDATION",
				`Validation failed: Expected at most ${this.args.length} arguments, got ${args.length}`,
			);
		return this.args.map((schema, index) =>
			normalizeValue(
				schema,
				decodeDeclaredDates(schema, args[index]),
				`args.${index}`,
			),
		);
	}

	/** Returns the received result as its schema outputs it, or throws `VALIDATION`. */
	checkResult(result: unknown): unknown {
		return this.returns
			? normalizeValue(
					this.returns,
					decodeDeclaredDates(this.returns, result),
					"result",
				)
			: result;
	}
}

/** What `prop.*` schemas expose about nested declarations; other libraries' expose nothing. */
interface ChecksSource {
	/** Set on every `prop.date()`. */
	_isDateSchema?: true;
	_functionChecks?: FunctionChecks | undefined;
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
	key: string,
): StandardSchemaV1 | undefined {
	const source = schema as ChecksSource | undefined;
	return source?._item ?? source?._fields?.[key];
}

/**
 * Turns the text of each `Date` back into one, where the schema declares
 * `prop.date()`. Only text that `Date.prototype.toJSON()` writes is converted;
 * the schema refuses anything else.
 *
 * @param value - Parsed message data, whose containers are updated in place
 */
function decodeDeclaredDates(
	schema: StandardSchemaV1 | undefined,
	value: unknown,
): unknown {
	if ((schema as ChecksSource | undefined)?._isDateSchema) {
		if (typeof value !== "string") return value;
		const date = new Date(value);
		return date.toJSON() === value ? date : value;
	}
	if (typeof value !== "object" || value === null) return value;
	const container = value as Record<string, unknown>;
	for (const key of Object.keys(container)) {
		const nested = getNestedSchema(schema, key);
		if (nested) container[key] = decodeDeclaredDates(nested, container[key]);
	}
	return value;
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
