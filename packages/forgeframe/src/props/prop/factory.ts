import type { FunctionSchemas } from "../function-checks";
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
import { EnumSchema, LiteralSchema, UnionSchema } from "./literals";
import {
	AnySchema,
	BooleanSchema,
	DateSchema,
	FunctionSchema,
	NumberSchema,
	StringSchema,
} from "./primitives";

/**
 * Schemas for a function's calls, passed to `prop.function()`.
 *
 * @typeParam A - Tuple of argument schemas.
 * @typeParam R - Result schema.
 * @public
 */
export interface FunctionSchemaOptions<
	A extends readonly StandardSchemaV1[] | undefined = undefined,
	R extends StandardSchemaV1 | undefined = undefined,
> {
	/**
	 * One schema per argument. Extra arguments are rejected, and an argument can
	 * be left out when its schema accepts `undefined`. Omit `args` to leave the
	 * arguments unchecked.
	 */
	args?: A;
	/** Schema for the result, or for what its promise resolves to. */
	returns?: R;
}

/** Makes trailing parameters that accept `undefined` optional. @internal */
type OptionalTrailing<T> = T extends readonly [...infer Rest, infer Last]
	? undefined extends Last
		? [...OptionalTrailing<Rest>, Last?]
		: T
	: T;

/** A schema's input or output type; unknown without a schema. @internal */
type SchemaSide<S, Side extends "input" | "output"> = S extends StandardSchemaV1
	? NonNullable<S["~standard"]["types"]>[Side]
	: unknown;

/** The input or output types of a schema tuple, in the same positions. @internal */
type SchemaSides<
	A extends readonly unknown[],
	Side extends "input" | "output",
> = { -readonly [K in keyof A]: SchemaSide<A[K], Side> };

/** Parameters inferred from argument schemas; any when there are none. @internal */
type SchemaParameters<
	A,
	Side extends "input" | "output",
> = A extends readonly StandardSchemaV1[]
	? OptionalTrailing<SchemaSides<A, Side>> extends infer P extends unknown[]
		? P
		: never
	: // biome-ignore lint/suspicious/noExplicitAny: Unchecked arguments accept anything, as an untyped prop.function() does.
		any[];

/**
 * The function the other window calls: it passes schema inputs, and receives
 * the result schema's output.
 *
 * @remarks
 * Exported because `prop.function({ args, returns })` returns a schema that
 * names it.
 * @public
 */
export type CheckedFunction<A, R> = (
	...args: SchemaParameters<A, "input">
) => SchemaSide<R, "output"> | Promise<SchemaSide<R, "output">>;

/**
 * The function to pass in: it receives the argument schemas' outputs, and
 * returns the result schema's input or a promise for it.
 *
 * @remarks
 * Exported because `prop.function({ args, returns })` returns a schema that
 * names it.
 * @public
 */
export type CheckedFunctionInput<A, R> = (
	...args: SchemaParameters<A, "output">
) => SchemaSide<R, "input"> | Promise<SchemaSide<R, "input">>;

/** Creates a function schema that only types the function. */
function createFunctionSchema<
	// biome-ignore lint/suspicious/noExplicitAny: Generic callbacks must accept arbitrary argument and return types.
	T extends (...args: any[]) => any = (...args: any[]) => any,
>(): FunctionSchema<T>;
/** Creates a function schema whose remote calls are checked by schemas. */
function createFunctionSchema<
	const A extends readonly StandardSchemaV1[] | undefined = undefined,
	R extends StandardSchemaV1 | undefined = undefined,
>(
	options: FunctionSchemaOptions<A, R>,
): FunctionSchema<CheckedFunction<A, R>, CheckedFunctionInput<A, R>>;
function createFunctionSchema(options?: FunctionSchemas): FunctionSchema {
	return new FunctionSchema(options);
}

/**
 * Factory functions for creating prop schemas.
 *
 * @remarks
 * Use these functions to define props with a fluent, chainable API.
 * All schemas implement StandardSchemaV1 and integrate with ForgeFrame's
 * validation system.
 *
 * @example
 * ```typescript
 * const props = {
 *   email: prop.string().email(),
 *   rememberMe: prop.boolean().default(false),
 *   tags: prop.array(prop.string()).default([]),
 * };
 * ```
 *
 * @public
 */
export const prop = {
	/**
	 * Creates a string schema.
	 */
	string: (): StringSchema => new StringSchema(),

	/**
	 * Creates a number schema.
	 */
	number: (): NumberSchema => new NumberSchema(),

	/**
	 * Creates a date schema.
	 */
	date: (): DateSchema => new DateSchema(),

	/**
	 * Creates a boolean schema.
	 */
	boolean: (): BooleanSchema => new BooleanSchema(),

	/**
	 * Creates a function schema.
	 *
	 * @remarks
	 * `prop.function<T>()` only types the function. With `args` or `returns`,
	 * its types are inferred and each remote call is checked: the window that
	 * owns the function checks the arguments before it runs, and the calling
	 * window checks the result. Either failure rejects the call with
	 * `VALIDATION`.
	 *
	 * @example
	 * ```typescript
	 * prop.function<(id: string) => void>();
	 * prop.function({
	 *   args: [prop.object({ transactionId: prop.string() })],
	 *   returns: prop.boolean(),
	 * });
	 * ```
	 */
	function: createFunctionSchema as typeof createFunctionSchema,

	/**
	 * Creates an array schema that validates each item.
	 *
	 * @typeParam T - Normalized item type.
	 * @typeParam I - Item input type.
	 * @param item - Schema used to validate each item.
	 */
	array: <T, I = T>(item: PropSchema<T, I>): ArraySchema<T, I> =>
		new ArraySchema(item),

	/**
	 * Creates a tuple schema with fixed positional item types.
	 *
	 * @typeParam S - Tuple of item schemas.
	 * @param schemas - Positional item schemas.
	 */
	tuple: <S extends readonly PropSchema<unknown, unknown>[]>(
		...schemas: S
	): TupleSchema<S> => new TupleSchema(schemas),

	/**
	 * Creates an object schema that validates the fields in `shape`.
	 *
	 * @typeParam S - Shape definition type.
	 * @param shape - Object mapping field names to schemas.
	 * @returns A new object schema whose types are inferred from `shape`.
	 */
	object: <S extends Record<string, PropSchema<unknown, unknown>>>(
		shape: S,
	): ObjectSchema<InferObjectShape<S>, InferObjectInputShape<S>> =>
		new ObjectSchema(shape),

	/**
	 * Creates a record schema for string-keyed objects.
	 *
	 * @typeParam T - Normalized record value type.
	 * @typeParam I - Record value input type.
	 * @param schema - Schema used to validate each record value.
	 */
	record: <T, I = T>(schema: PropSchema<T, I>): RecordSchema<T, I> =>
		new RecordSchema(schema),

	/**
	 * Creates a literal schema for exact value matching.
	 *
	 * @param value - Exact value to match.
	 */
	literal: <T extends string | number | boolean>(value: T): LiteralSchema<T> =>
		new LiteralSchema(value),

	/**
	 * Creates an enum schema for a set of allowed values.
	 *
	 * @param values - Allowed values.
	 */
	enum: <const T extends string | number>(
		values: readonly T[],
	): EnumSchema<T> => new EnumSchema(values),

	/**
	 * Creates a union schema that accepts any matching branch.
	 *
	 * @typeParam S - Tuple of branch schemas.
	 * @param schemas - One or more schemas to try in order.
	 */
	union: <
		S extends readonly [
			PropSchema<unknown, unknown>,
			...PropSchema<unknown, unknown>[],
		],
	>(
		...schemas: S
	): UnionSchema<S> => new UnionSchema(schemas),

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
	any: <T = NonNullable<unknown> | null>(): AnySchema<T> => new AnySchema<T>(),
} as const;
