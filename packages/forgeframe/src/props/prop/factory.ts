import type { RemoteValue, SentValue } from "../../types/runtime";
import type { StandardSchemaV1 } from "../schema";
import type { FunctionSchema } from "./primitives";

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
export interface FunctionSchemaFactory {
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
export * as prop from "./builders";
