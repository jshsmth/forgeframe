import type { RemoteValue, SentValue } from "../../types/runtime";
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
 * Schemas for a function's calls, passed to `prop.function()`.
 *
 * @typeParam A - Tuple of argument schemas.
 * @typeParam R - Result schema.
 * @public
 */
export interface FunctionSchemaOptions<
	A extends readonly StandardSchemaV1[] = readonly StandardSchemaV1[],
	R extends StandardSchemaV1 | undefined = undefined,
> {
	/**
	 * One schema per argument; `[]` for a function without arguments. Extra
	 * arguments are rejected, and an argument can be left out when its schema
	 * accepts `undefined`.
	 */
	args: A;
	/**
	 * Schema for the result, or for what its promise resolves to. Leave it out
	 * for a callback that gives no result: whatever it returns is dropped before
	 * it leaves its window.
	 */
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

/** Parameters inferred from argument schemas. @internal */
type SchemaParameters<
	A,
	Side extends "input" | "output",
> = A extends readonly StandardSchemaV1[]
	? OptionalTrailing<SchemaSides<A, Side>> extends infer P extends unknown[]
		? P
		: never
	: never;

/** Arguments as they arrive: a function among them returns a promise. @internal */
type ReceivedParameters<P> = {
	[K in keyof P]: RemoteValue<P[K]>;
} extends infer Received extends unknown[]
	? Received
	: never;

/** A result or a promise for it; `void` without a result schema. @internal */
type SchemaResult<
	R,
	Side extends "input" | "output",
> = R extends StandardSchemaV1
	? SchemaSide<R, Side> | Promise<SchemaSide<R, Side>>
	: // biome-ignore lint/suspicious/noConfusingVoidType: Used only as a return type, so callbacks may return anything.
		void;

/**
 * The function the other window calls: it passes schema inputs, and receives
 * the result schema's output, or nothing without a `returns` schema.
 *
 * @remarks
 * Exported because `prop.function({ args, returns })` returns a schema that
 * names it.
 * @public
 */
export type CheckedFunction<A, R> = (
	...args: SchemaParameters<A, "input">
) => SchemaResult<R, "output">;

/**
 * The function to pass in: it receives the argument schemas' outputs, and
 * returns the result schema's input or a promise for it. Without a `returns`
 * schema any returned value is ignored.
 *
 * @remarks
 * A function in its arguments belongs to the other window, so calling it
 * returns a promise.
 *
 * Exported because `prop.function({ args, returns })` returns a schema that
 * names it.
 * @public
 */
export type CheckedFunctionInput<A, R> = (
	...args: ReceivedParameters<SchemaParameters<A, "output">>
) => SchemaResult<R, "input">;

/** The types of `prop.function()` and `prop.function.unchecked()`. @internal */
interface FunctionSchemaFactory {
	/** Creates a function schema whose remote calls are checked by schemas. */
	<
		const A extends readonly StandardSchemaV1[],
		R extends StandardSchemaV1 | undefined = undefined,
	>(
		options: FunctionSchemaOptions<A, R>,
	): FunctionSchema<CheckedFunction<A, R>, CheckedFunctionInput<A, R>>;

	/**
	 * Creates a function schema that types the function without checking its
	 * calls.
	 *
	 * @remarks
	 * ForgeFrame checks only that the value is a function. Neither its arguments
	 * nor its result are validated, so treat both as untrusted input.
	 *
	 * The function to pass in can return its result or a promise for it, and
	 * receives functions in its arguments as they arrive, returning promises.
	 *
	 * @typeParam T - The function's type; any arguments and result by default.
	 */
	unchecked<
		// biome-ignore lint/suspicious/noExplicitAny: Generic callbacks must accept arbitrary argument and return types.
		T extends (...args: any[]) => any = (...args: any[]) => any,
	>(): FunctionSchema<T, SentValue<T>>;
}

const createFunctionSchema = /* @__PURE__ */ Object.assign(
	(options?: FunctionSchemas): FunctionSchema =>
		new FunctionSchema(new FunctionChecks(options)),
	{ unchecked: (): FunctionSchema => new FunctionSchema() },
) as FunctionSchemaFactory;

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
	 * Creates a schema for errors, which arrive with their message, name and code.
	 */
	error: (): ErrorSchema => new ErrorSchema(),

	/**
	 * Creates a schema for regular expressions.
	 *
	 * @remarks
	 * A pattern from another site can be slow on purpose, so do not run one that
	 * you do not trust on long text.
	 */
	regexp: (): RegExpSchema => new RegExpSchema(),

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
	promise: <T, I = T>(value: StandardSchemaV1<I, T>): PromiseSchema<T, I> =>
		new PromiseSchema(value),

	/**
	 * Creates a boolean schema.
	 */
	boolean: (): BooleanSchema => new BooleanSchema(),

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
	function: createFunctionSchema as FunctionSchemaFactory,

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
	any: (() => new AnySchema()) as {
		// An overload, because a type parameter would take the type that a
		// container such as `prop.array(prop.any())` allows for its item.
		(): AnySchema<NonNullable<unknown> | null>;
		<T>(): AnySchema<T>;
	},
} as const;
