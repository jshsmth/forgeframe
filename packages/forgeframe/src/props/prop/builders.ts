/**
 * @packageDocumentation
 * The schema builders, used as `prop.*`.
 *
 * @remarks
 * The members of `prop`, and nothing else: each value export here is one.
 * They are separate exports in a published file of their own, so a customer's
 * bundler leaves out the ones that a page does not use. It would keep every
 * member of an object.
 */

import { FunctionChecks, type FunctionSchemas } from "../function-checks";
import type { StandardSchemaV1 } from "../schema";
import type { PropSchema } from "./base";
import {
	ArraySchema,
	type InferObjectInputShape,
	type InferObjectShape,
	ObjectSchema,
	RecordSchema,
	TupleSchema,
} from "./composite";
import type { FunctionSchemaFactory } from "./factory";
import { EnumSchema, LiteralSchema, UnionSchema } from "./literals";
import {
	AnySchema,
	BooleanSchema,
	DateSchema,
	ErrorSchema,
	FunctionSchema,
	NumberSchema,
	PromiseSchema,
	RegExpSchema,
	StringSchema,
} from "./primitives";

/**
 * Creates a function schema.
 *
 * @remarks
 * The function's types come from the schemas, and each remote call is
 * checked: the window that owns the function checks the arguments before it
 * runs, and the calling window checks the result. Either failure rejects the
 * call with `VALIDATION`. `args` is required; use `[]` for no arguments.
 * Without `returns` the call gives no result.
 *
 * `prop.function.unchecked<T>()` types a function without checking its calls.
 *
 * @example
 * ```typescript
 * prop.function({ args: [prop.string()] });
 * prop.function({
 *   args: [prop.object({ transactionId: prop.string() })],
 *   returns: prop.boolean(),
 * });
 * prop.function.unchecked<(id: string) => void>();
 * ```
 */
const createFunctionSchema = /* @__PURE__ */ Object.assign(
	(options?: FunctionSchemas): FunctionSchema =>
		new FunctionSchema(new FunctionChecks(options)),
	{ unchecked: (): FunctionSchema => new FunctionSchema() },
) as FunctionSchemaFactory;

/**
 * Creates a string schema.
 */
export const string = (): StringSchema => new StringSchema();

/**
 * Creates a number schema.
 */
export const number = (): NumberSchema => new NumberSchema();

/**
 * Creates a date schema.
 */
export const date = (): DateSchema => new DateSchema();

/**
 * Creates a schema for errors, which arrive with their message, name and code.
 */
export const error = (): ErrorSchema => new ErrorSchema();

/**
 * Creates a schema for regular expressions.
 *
 * @remarks
 * A pattern from another site can be slow on purpose, so do not run one that
 * you do not trust on long text.
 */
export const regexp = (): RegExpSchema => new RegExpSchema();

/**
 * Creates a schema for promises, from the schema of the value they resolve to.
 *
 * @throws ForgeFrameError `VALIDATION` without a schema
 *
 * @example
 * ```typescript
 * props: { quote: prop.promise(prop.object({ total: prop.number() })) }
 * ```
 */
export const promise = <T, I = T>(
	value: StandardSchemaV1<I, T>,
): PromiseSchema<T, I> => new PromiseSchema(value);

/**
 * Creates a boolean schema.
 */
export const boolean = (): BooleanSchema => new BooleanSchema();

/**
 * Creates an array schema that validates each item.
 *
 * @typeParam T - Normalized item type.
 * @typeParam I - Item input type.
 * @param item - Schema used to validate each item.
 */
export const array = <T, I = T>(item: PropSchema<T, I>): ArraySchema<T, I> =>
	new ArraySchema(item);

/**
 * Creates a tuple schema with fixed positional item types.
 *
 * @typeParam S - Tuple of item schemas.
 * @param schemas - Positional item schemas.
 */
export const tuple = <S extends readonly PropSchema<unknown, unknown>[]>(
	...schemas: S
): TupleSchema<S> => new TupleSchema(schemas);

/**
 * Creates an object schema that validates the fields in `shape`.
 *
 * @typeParam S - Shape definition type.
 * @param shape - Object mapping field names to schemas.
 * @returns A new object schema whose types are inferred from `shape`.
 */
export const object = <S extends Record<string, PropSchema<unknown, unknown>>>(
	shape: S,
): ObjectSchema<InferObjectShape<S>, InferObjectInputShape<S>> =>
	new ObjectSchema(shape);

/**
 * Creates a record schema for string-keyed objects.
 *
 * @typeParam T - Normalized record value type.
 * @typeParam I - Record value input type.
 * @param schema - Schema used to validate each record value.
 */
export const record = <T, I = T>(
	schema: PropSchema<T, I>,
): RecordSchema<T, I> => new RecordSchema(schema);

/**
 * Creates a literal schema for exact value matching.
 *
 * @param value - Exact value to match.
 */
export const literal = <T extends string | number | boolean>(
	value: T,
): LiteralSchema<T> => new LiteralSchema(value);

/**
 * Creates an enum schema for a set of allowed values.
 *
 * @param values - Allowed values.
 */
const createEnumSchema = <const T extends string | number>(
	values: readonly T[],
): EnumSchema<T> => new EnumSchema(values);

/**
 * Creates a union schema that accepts any matching branch.
 *
 * @typeParam S - Tuple of branch schemas.
 * @param schemas - One or more schemas to try in order.
 */
export const union = <
	S extends readonly [
		PropSchema<unknown, unknown>,
		...PropSchema<unknown, unknown>[],
	],
>(
	...schemas: S
): UnionSchema<S> => new UnionSchema(schemas);

/**
 * Creates a schema that accepts any defined value without checking it.
 *
 * @remarks
 * Use it for values that are deliberately unchecked. The type parameter
 * only types the value; nothing validates it at runtime.
 *
 * @typeParam T - Type of the accepted value.
 * @returns A new schema that accepts any defined value.
 */
export const any = (() => new AnySchema()) as {
	// An overload, because a type parameter would take the type that a
	// container such as `prop.array(prop.any())` allows for its item.
	(): AnySchema<NonNullable<unknown> | null>;
	<T>(): AnySchema<T>;
};

export { createEnumSchema as enum, createFunctionSchema as function };
