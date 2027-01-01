import { ForgeFrameError } from "../../errors";
import {
	isDate,
	isObjectRecord,
	isPlainObject,
} from "../../utils/realm-values";
import {
	isAsyncSchemaResult,
	isStandardSchema,
	type StandardSchemaV1,
	type StandardSchemaV1Issue,
	type StandardSchemaV1Props,
	type StandardSchemaV1Result,
} from "../schema";
import { doubtOutput, QuickSchema } from "./self-acceptance";

/**
 * What `_validate` returns for a rejected value. An accepted value is returned
 * itself, so that a nested schema allocates nothing to report success.
 * @internal
 */
export class Failure {
	constructor(readonly issues: readonly StandardSchemaV1Issue[]) {}

	/** The same failure, seen from the container that holds the value. */
	at(segment: PropertyKey): Failure {
		return new Failure(
			this.issues.map((issue) => ({
				...issue,
				path: [segment, ...(issue.path || [])],
			})),
		);
	}
}

/** Rejects a value with one issue. @internal */
export function fail(message: string): Failure {
	return new Failure([{ message }]);
}

export function getValueKind(value: unknown): string {
	if (Array.isArray(value)) {
		return "array";
	}

	if (isDate(value)) {
		return "Date";
	}

	return typeof value;
}

export function defineDataProperty(
	target: Record<string, unknown>,
	key: string,
	value: unknown,
): void {
	// Assignment is faster, but only safe when no inherited setter, read-only
	// property, or `__proto__` can intercept it, so check the prototype chain too.
	if (!(key in target)) {
		target[key] = value;
		return;
	}
	Object.defineProperty(target, key, {
		configurable: true,
		enumerable: true,
		writable: true,
		value,
	});
}

export function validateDateBound(date: Date, method: "min" | "max"): number {
	const time = isDate(date) ? date.getTime() : Number.NaN;

	if (Number.isNaN(time)) {
		throw new ForgeFrameError(
			"VALIDATION",
			`prop.date().${method}() requires a valid Date`,
		);
	}

	return time;
}

/**
 * One schema refinement. Refinements accumulate: checks run by rank, then in
 * the order they were added, and the first failure is reported.
 * @internal
 */
export interface SchemaCheck<T> {
	rank: number;
	message: string;
	test: (value: T) => boolean;
}

/** Adds a refinement without replacing earlier refinements of the same kind. @internal */
function addSchemaCheck<T>(
	checks: readonly SchemaCheck<T>[],
	check: SchemaCheck<T>,
): readonly SchemaCheck<T>[] {
	return [...checks, check].sort((a, b) => a.rank - b.rank);
}

/** Finds the first failed refinement for a value of the schema's base type. @internal */
export function findFailedSchemaCheck<T>(
	checks: readonly SchemaCheck<T>[],
	value: T,
): Failure | undefined {
	for (const check of checks)
		if (!check.test(value)) return fail(check.message);
	return undefined;
}

export type InferSchemaValue<S extends PropSchema<unknown, unknown>> =
	S extends PropSchema<infer Output, unknown> ? Output : never;

export type InferSchemaInput<S extends PropSchema<unknown, unknown>> =
	S extends PropSchema<unknown, infer Input> ? Input : never;

export type InferTupleShape<S extends readonly PropSchema<unknown, unknown>[]> =
	{
		-readonly [K in keyof S]: InferSchemaValue<S[K]>;
	};

export type InferTupleInputShape<
	S extends readonly PropSchema<unknown, unknown>[],
> = {
	-readonly [K in keyof S]: InferSchemaInput<S[K]>;
};

/**
 * Output of a schema with a default: `undefined` input is replaced, so
 * `undefined` remains only when the default value itself can be `undefined`.
 *
 * @remarks
 * Exported because `.default()` signatures name it, so declaration emit of
 * code that uses them can refer to it.
 * @public
 */
export type DefaultedSchemaOutput<T, D> =
	Exclude<T, undefined> | (undefined extends D ? undefined : never);

/**
 * Copies array, plain-object and `Date` defaults, so instances never share a
 * default value. Shared and cyclic references are copied once, keeping the
 * default's shape. Other values, such as class instances, are returned as is.
 * @internal
 */
export function copyDefaultValue(
	value: unknown,
	copies: WeakMap<object, unknown> = new WeakMap(),
): unknown {
	if (!isObjectRecord(value)) return value;
	if (copies.has(value)) return copies.get(value);
	if (isDate(value)) {
		const copy = new Date(value.getTime());
		copies.set(value, copy);
		return copy;
	}
	if (Array.isArray(value)) {
		const copy: unknown[] = new Array(value.length);
		copies.set(value, copy);
		for (let index = 0; index < value.length; index += 1) {
			if (index in value) copy[index] = copyDefaultValue(value[index], copies);
		}
		return copy;
	}
	if (isPlainObject(value)) {
		const copy: Record<string, unknown> = {};
		copies.set(value, copy);
		for (const [key, entry] of Object.entries(value)) {
			// Define, not assign: an own `__proto__` key must stay an own key
			// rather than replace the copy's prototype.
			defineDataProperty(copy, key, copyDefaultValue(entry, copies));
		}
		return copy;
	}
	return value;
}

/**
 * Rejects a missing nested schema when a composite schema is built.
 * @internal
 */
export function assertNestedSchema(schema: unknown, message: string): void {
	if (!isStandardSchema(schema))
		throw new ForgeFrameError("VALIDATION", message);
}

/**
 * Abstract base class for all ForgeFrame prop schemas.
 *
 * @remarks
 * Prop schemas are immutable builders. Methods such as {@link PropSchema.optional},
 * {@link PropSchema.nullable}, and {@link PropSchema.default} return cloned
 * schemas instead of mutating the original instance.
 *
 * @typeParam T - The output type after validation.
 * @typeParam I - The input type accepted before validation.
 *
 * @public
 */
export abstract class PropSchema<T, I = T>
	extends QuickSchema
	implements StandardSchemaV1<I, T>
{
	/** @internal */
	protected _optional = false;
	/** @internal */
	protected _nullable = false;
	/** @internal */
	protected _default?: T | (() => T) | undefined = undefined;
	/** Whether `_validate` decides unhandled `null` and `undefined`. @internal */
	protected _delegatesAbsence = false;

	/** The `validate` this schema was made with, to notice a replacement. */
	private readonly _ownValidate = (value: unknown) =>
		toResult(this._validateInput(value));

	/** @internal */
	readonly "~standard": StandardSchemaV1Props<I, T> = {
		version: 1,
		vendor: "forgeframe",
		validate: this._ownValidate,
	};

	/** @internal */
	protected abstract _validate(value: unknown): T | Failure;

	/**
	 * Whether validating a supplied value would return it unchanged: `false` when
	 * it would be rejected, `undefined` when only validating can tell. It runs no
	 * code of the app, so the caller can still validate afterwards.
	 * @internal
	 */
	protected _matches(value: unknown): boolean | undefined {
		const output = this._validate(value);
		if (output instanceof Failure) return false;
		return Object.is(output, value) || undefined;
	}

	/** {@link PropSchema._matches} for any value, including an absent one. @internal */
	override _accepts(value: unknown): boolean | undefined {
		if (this._isReplaced()) return undefined;
		if (value === null && (this._nullable || !this._delegatesAbsence))
			return this._nullable;
		if (value === undefined) {
			if (this._default !== undefined) return undefined;
			if (this._optional || !this._delegatesAbsence) return this._optional;
		}
		return this._matches(value);
	}

	/** @internal */
	override _isReplaced(): boolean {
		return this["~standard"].validate !== this._ownValidate;
	}

	/** Validates a value for the container that holds this schema. @internal */
	_validateNested(value: unknown): T | Failure {
		return this._isReplaced()
			? (new ForeignSchema(this)._validateInput(value) as T | Failure)
			: this._validateInput(value);
	}

	/** @internal */
	_hasDefault(): boolean {
		return this._default !== undefined;
	}

	/** @internal */
	protected _getDefaultValue(): T {
		return typeof this._default === "function"
			? (this._default as () => T)()
			: (copyDefaultValue(this._default) as T);
	}

	/**
	 * Decides presence, then validates a supplied value. A default takes
	 * precedence over optionality and is returned without validation.
	 * @internal
	 */
	_validateInput(value: unknown): T | Failure {
		if (value === null) {
			if (this._nullable) return null as T;
			if (!this._delegatesAbsence) return fail("Expected a value, got null");
		}
		if (value === undefined) {
			if (this._default !== undefined) {
				const fallback = this._getDefaultValue();
				if (!this._accepts(fallback)) doubtOutput();
				return fallback;
			}
			if (this._optional) return undefined as T;
			if (!this._delegatesAbsence) return fail("Required");
		}
		return this._validate(value);
	}

	/**
	 * Marks this prop as optional.
	 *
	 * @returns A cloned schema that accepts `undefined`.
	 */
	optional(): PropSchema<T | undefined, I | undefined> {
		const clone = this._clone();
		clone._optional = true;
		return clone;
	}

	/**
	 * Marks this prop as nullable.
	 *
	 * @returns A cloned schema that accepts `null`.
	 */
	nullable(): PropSchema<T | null, I | null> {
		const clone = this._clone();
		clone._nullable = true;
		return clone;
	}

	/**
	 * Sets a default value for this prop.
	 *
	 * @remarks
	 * The default replaces `undefined` input, so the output excludes `undefined`
	 * unless the default itself can be `undefined`, even after `.optional()`.
	 *
	 * Array, plain-object and `Date` defaults are copied for each use, so
	 * instances never share them.
	 *
	 * Passing `undefined` sets no default and removes an earlier one, so a
	 * required prop stays required. Use `.optional()` to accept a missing value.
	 *
	 * @param value - Non-callable default value or a factory that returns the default value.
	 * Function defaults must use a factory, for example `.default(() => callback)`.
	 * @returns A cloned schema that uses the default when input is `undefined`.
	 */
	default<D extends Exclude<T, (...args: never[]) => unknown>>(
		value: D,
	): PropSchema<DefaultedSchemaOutput<T, D>, I | undefined>;
	default<D extends T>(
		value: () => D,
	): PropSchema<DefaultedSchemaOutput<T, D>, I | undefined>;
	default(value: T | (() => T)): PropSchema<unknown, I | undefined> {
		const clone = this._clone();
		clone._default = value;
		return clone;
	}

	/**
	 * Copies this schema, so a builder method can change the copy. The copy
	 * shares the nested schemas and refinements, which never change.
	 * @internal
	 */
	protected _clone(): this {
		const clone = Object.create(Object.getPrototypeOf(this) as object) as this;
		// The copied `validate` would run the original schema.
		const validate = (value: unknown) => toResult(clone._validateInput(value));
		return Object.assign(clone, this, {
			_ownValidate: validate,
			"~standard": { ...this["~standard"], validate },
		});
	}
}

/** The Standard Schema form of an output. */
function toResult<T>(output: T | Failure): StandardSchemaV1Result<T> {
	return output instanceof Failure
		? { issues: output.issues }
		: { value: output };
}

/** Runs another library's schema inside a `prop.*` container. */
class ForeignSchema extends PropSchema<unknown> {
	protected override _delegatesAbsence = true;

	constructor(private readonly _schema: StandardSchemaV1) {
		super();
	}

	protected _validate(value: unknown): unknown {
		doubtOutput();
		const result = this._schema["~standard"].validate(value);
		if (isAsyncSchemaResult(result))
			throw new ForgeFrameError(
				"VALIDATION",
				"Async schema validation is not supported. Use synchronous schemas.",
			);
		return result.issues ? new Failure(result.issues) : result.value;
	}

	/** Only a validation may run it, because it can have side effects. */
	protected override _matches(): undefined {
		return undefined;
	}
}

/** A nested schema in the form containers run. @internal */
export function toPropSchema<T>(
	schema: StandardSchemaV1<unknown, T>,
): PropSchema<T, unknown> {
	return (
		schema instanceof PropSchema ? schema : new ForeignSchema(schema)
	) as PropSchema<T, unknown>;
}

/**
 * A schema with accumulating refinements over `C`, the checked aspect of its
 * value, such as an array's length.
 * @internal
 */
export abstract class RefinableSchema<T, I, C> extends PropSchema<T, I> {
	/** @internal */
	protected _checks: readonly SchemaCheck<C>[] = [];

	/** @internal */
	protected _withCheck(check: SchemaCheck<C>): this {
		const clone = this._clone();
		clone._checks = addSchemaCheck(this._checks, check);
		return clone;
	}
}
