import { ForgeFrameError } from "../../errors";
import { isDate, isError, isPromise, isRegExp } from "../../utils/realm-values";
import { FunctionChecks } from "../function-checks";
import {
	isStandardSchema,
	type StandardSchemaV1,
	type StandardSchemaV1Result,
} from "../schema";
import {
	findFailedSchemaCheck,
	getValueKind,
	PropSchema,
	RefinableSchema,
	validateDateBound,
} from "./base";

/** Checks absolute HTTP(S) URL syntax without normalizing the schema output. */
function isHttpUrl(value: string): boolean {
	try {
		const url = new URL(value);
		return url.protocol === "http:" || url.protocol === "https:";
	} catch {
		return false;
	}
}

/** String refinements run length checks, then URL syntax, then patterns. */
const STRING_LENGTH_RANK = 0;
const STRING_URL_RANK = 1;
const STRING_PATTERN_RANK = 2;

/** Number refinements run integer checks, then lower bounds, then upper bounds. */
const NUMBER_INTEGER_RANK = 0;
const NUMBER_LOWER_BOUND_RANK = 1;
const NUMBER_UPPER_BOUND_RANK = 2;

/** Date refinements run lower bounds, then upper bounds. */
const DATE_LOWER_BOUND_RANK = 0;
const DATE_UPPER_BOUND_RANK = 1;

/**
 * Schema for string props with optional validation constraints.
 *
 * @remarks
 * String schemas can trim values before validation and can enforce length,
 * pattern, email, URL, and UUID constraints. Constraints accumulate, so
 * `.email().pattern(...)` requires both.
 *
 * @public
 */
export class StringSchema extends RefinableSchema<string, string, string> {
	private _trim = false;

	/** @internal */
	protected _validate(value: unknown): StandardSchemaV1Result<string> {
		if (typeof value !== "string") {
			return { issues: [{ message: `Expected string, got ${typeof value}` }] };
		}

		const str = this._trim ? value.trim() : value;
		const issue = findFailedSchemaCheck(this._checks, str);
		return issue ? { issues: [issue] } : { value: str };
	}

	/**
	 * Requires a minimum string length.
	 *
	 * @param length - Minimum number of characters.
	 * @returns A cloned string schema with the minimum length constraint.
	 */
	min(length: number): StringSchema {
		return this._withCheck({
			rank: STRING_LENGTH_RANK,
			message: `String must be at least ${length} characters`,
			test: (value) => value.length >= length,
		});
	}

	/**
	 * Requires a maximum string length.
	 *
	 * @param length - Maximum number of characters.
	 * @returns A cloned string schema with the maximum length constraint.
	 */
	max(length: number): StringSchema {
		return this._withCheck({
			rank: STRING_LENGTH_RANK,
			message: `String must be at most ${length} characters`,
			test: (value) => value.length <= length,
		});
	}

	/**
	 * Requires an exact string length.
	 *
	 * @param length - Exact number of characters.
	 * @returns A cloned string schema with matching minimum and maximum length constraints.
	 */
	length(length: number): StringSchema {
		return this.min(length).max(length);
	}

	/**
	 * Requires the string to match a regular expression.
	 *
	 * @param regex - Pattern to match.
	 * @param message - Optional custom error message.
	 * @returns A cloned string schema with the pattern constraint.
	 * @throws `ForgeFrameError` with code `VALIDATION` when `regex` is not a
	 * regular expression, such as a string from plain JavaScript.
	 */
	pattern(regex: RegExp, message?: string): StringSchema {
		if (!isRegExp(regex)) {
			// Without a `source` it would match every text.
			throw new ForgeFrameError(
				"VALIDATION",
				`prop.string().pattern() requires a regular expression, such as /^[a-z]+$/, got ${getValueKind(regex)}`,
			);
		}
		return this._withCheck({
			rank: STRING_PATTERN_RANK,
			message: message || `String must match pattern ${regex}`,
			// A fresh copy keeps the flags, so a sticky pattern stays anchored to the
			// start, without reading or moving the caller's lastIndex.
			test: (value) => new RegExp(regex.source, regex.flags).test(value),
		});
	}

	/**
	 * Validates the string as an email address.
	 *
	 * @returns A cloned string schema with an email pattern constraint.
	 */
	email(): StringSchema {
		return this.pattern(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Invalid email address");
	}

	/**
	 * Validates the string as an HTTP or HTTPS URL.
	 *
	 * @returns A cloned string schema requiring a parseable absolute HTTP(S) URL.
	 */
	url(): StringSchema {
		return this._withCheck({
			rank: STRING_URL_RANK,
			message: "Invalid URL",
			test: isHttpUrl,
		});
	}

	/**
	 * Validates the string as a UUID.
	 *
	 * @returns A cloned string schema with a UUID pattern constraint.
	 */
	uuid(): StringSchema {
		return this.pattern(
			/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
			"Invalid UUID",
		);
	}

	/**
	 * Trims leading and trailing whitespace before validation.
	 *
	 * @returns A cloned string schema that validates and returns the trimmed value.
	 */
	trim(): StringSchema {
		const clone = this._clone();
		clone._trim = true;
		return clone;
	}

	/**
	 * Requires a non-empty string.
	 *
	 * @returns A cloned string schema that also requires at least 1 character.
	 */
	nonempty(): StringSchema {
		return this.min(1);
	}
}

/**
 * Schema for number props with optional validation constraints.
 *
 * @remarks
 * Number schemas reject nonfinite values and can enforce range constraints or
 * integer-only values. Constraints accumulate, so `.min(10).positive()`
 * requires both.
 *
 * @public
 */
export class NumberSchema extends RefinableSchema<number, number, number> {
	/** @internal */
	protected _validate(value: unknown): StandardSchemaV1Result<number> {
		if (typeof value !== "number") {
			return { issues: [{ message: `Expected number, got ${typeof value}` }] };
		}
		if (Number.isNaN(value)) {
			return { issues: [{ message: "Expected number, got NaN" }] };
		}
		if (!Number.isFinite(value)) {
			return { issues: [{ message: "Expected finite number" }] };
		}
		const issue = findFailedSchemaCheck(this._checks, value);
		return issue ? { issues: [issue] } : { value };
	}

	/**
	 * Requires a minimum number value.
	 *
	 * @param n - Minimum value, inclusive.
	 * @returns A cloned number schema with the minimum value constraint.
	 */
	min(n: number): NumberSchema {
		return this._withCheck({
			rank: NUMBER_LOWER_BOUND_RANK,
			message: `Number must be >= ${n}`,
			test: (value) => value >= n,
		});
	}

	/**
	 * Requires a maximum number value.
	 *
	 * @param n - Maximum value, inclusive.
	 * @returns A cloned number schema with the maximum value constraint.
	 */
	max(n: number): NumberSchema {
		return this._withCheck({
			rank: NUMBER_UPPER_BOUND_RANK,
			message: `Number must be <= ${n}`,
			test: (value) => value <= n,
		});
	}

	/**
	 * Requires an integer value.
	 *
	 * @returns A cloned number schema that accepts only integers.
	 */
	int(): NumberSchema {
		return this._withCheck({
			rank: NUMBER_INTEGER_RANK,
			message: "Expected integer",
			test: Number.isInteger,
		});
	}

	/**
	 * Requires a positive value greater than zero.
	 *
	 * @returns A cloned number schema with a positive-value constraint.
	 */
	positive(): NumberSchema {
		return this._withCheck({
			rank: NUMBER_LOWER_BOUND_RANK,
			message: "Number must be > 0",
			test: (value) => value > 0,
		});
	}

	/**
	 * Requires a value greater than or equal to zero.
	 *
	 * @returns A cloned number schema with a non-negative constraint.
	 */
	nonnegative(): NumberSchema {
		return this.min(0);
	}

	/**
	 * Requires a negative value less than zero.
	 *
	 * @returns A cloned number schema with a negative-value constraint.
	 */
	negative(): NumberSchema {
		return this._withCheck({
			rank: NUMBER_UPPER_BOUND_RANK,
			message: "Number must be < 0",
			test: (value) => value < 0,
		});
	}
}

/**
 * Schema for `Date` props with optional range constraints.
 *
 * @remarks
 * Date schemas accept only valid `Date` instances. String timestamps and
 * numeric timestamps must be converted to `Date` before validation. Range
 * constraints accumulate.
 *
 * @public
 */
export class DateSchema extends RefinableSchema<Date, Date, number> {
	/** @internal */
	protected _validate(value: unknown): StandardSchemaV1Result<Date> {
		if (!isDate(value)) {
			return {
				issues: [{ message: `Expected Date, got ${getValueKind(value)}` }],
			};
		}

		const time = value.getTime();
		if (Number.isNaN(time)) {
			return { issues: [{ message: "Expected valid Date" }] };
		}

		const issue = findFailedSchemaCheck(this._checks, time);
		return issue ? { issues: [issue] } : { value };
	}

	/**
	 * Requires the date to be on or after the provided value.
	 *
	 * @param date - Minimum date, inclusive.
	 * @returns A cloned date schema with the minimum date constraint.
	 *
	 * @throws ForgeFrameError `VALIDATION` if `date` is an invalid `Date`.
	 */
	min(date: Date): DateSchema {
		const minTime = validateDateBound(date, "min");
		return this._withCheck({
			rank: DATE_LOWER_BOUND_RANK,
			message: `Date must be on or after ${new Date(minTime).toISOString()}`,
			test: (time) => time >= minTime,
		});
	}

	/**
	 * Requires the date to be on or before the provided value.
	 *
	 * @param date - Maximum date, inclusive.
	 * @returns A cloned date schema with the maximum date constraint.
	 *
	 * @throws ForgeFrameError `VALIDATION` if `date` is an invalid `Date`.
	 */
	max(date: Date): DateSchema {
		const maxTime = validateDateBound(date, "max");
		return this._withCheck({
			rank: DATE_UPPER_BOUND_RANK,
			message: `Date must be on or before ${new Date(maxTime).toISOString()}`,
			test: (time) => time <= maxTime,
		});
	}
}

/**
 * Schema for boolean props.
 *
 * @public
 */
export class BooleanSchema extends PropSchema<boolean> {
	/** @internal */
	protected _validate(value: unknown): StandardSchemaV1Result<boolean> {
		if (typeof value !== "boolean") {
			return { issues: [{ message: `Expected boolean, got ${typeof value}` }] };
		}

		return { value };
	}
}

/**
 * Schema for function props.
 *
 * @remarks
 * Validation checks only that the value is a function. The function bridge
 * applies the `args` and `returns` schemas to each remote call, so the
 * function keeps its identity.
 *
 * @typeParam T - Function type the other window calls.
 * @typeParam I - Function type accepted as input.
 *
 * @public
 */
export class FunctionSchema<
	// biome-ignore lint/suspicious/noExplicitAny: Generic callbacks must accept arbitrary argument and return types.
	T extends (...args: any[]) => any = (...args: any[]) => any,
	I = T,
> extends PropSchema<T, I> {
	/** @internal */
	readonly _functionChecks: FunctionChecks | undefined;

	constructor(checks?: FunctionChecks) {
		super();
		this._functionChecks = checks;
	}

	/** Checks factory outputs without invoking the returned callback or applying the default again. */
	protected override _validateInput(value: unknown): StandardSchemaV1Result<T> {
		if (value === undefined && this._default !== undefined) {
			const fallback = this._getDefaultValue();
			if (
				(fallback === null && this._nullable) ||
				(fallback === undefined && this._optional)
			) {
				return { value: fallback };
			}
			return this._validate(fallback);
		}
		return super._validateInput(value);
	}

	/** @internal */
	protected _validate(value: unknown): StandardSchemaV1Result<T> {
		if (typeof value !== "function") {
			return {
				issues: [{ message: `Expected function, got ${typeof value}` }],
			};
		}

		return { value: value as T };
	}
}

/**
 * Schema that accepts any value.
 *
 * @remarks
 * Accepts null by default since "any" means any value.
 *
 * @public
 */
export class AnySchema<T = NonNullable<unknown> | null> extends PropSchema<T> {
	constructor() {
		super();
		this._nullable = true;
	}

	/** @internal */
	protected _validate(value: unknown): StandardSchemaV1Result<T> {
		return { value: value as T };
	}
}

/**
 * Schema for errors.
 *
 * @remarks
 * An error crosses with its message, its `name` and its `code` only, so it
 * arrives as a plain `Error` whose `cause` is a `RemoteErrorCause`.
 *
 * @public
 */
export class ErrorSchema extends PropSchema<Error> {
	/** @internal */
	protected _validate(value: unknown): StandardSchemaV1Result<Error> {
		return isError(value)
			? { value }
			: {
					issues: [{ message: `Expected Error, got ${getValueKind(value)}` }],
				};
	}
}

/**
 * Schema for regular expressions.
 *
 * @remarks
 * A pattern from another site can be slow on purpose. Do not run one that you
 * do not trust on long text.
 *
 * @public
 */
export class RegExpSchema extends PropSchema<RegExp> {
	/** @internal */
	protected _validate(value: unknown): StandardSchemaV1Result<RegExp> {
		return isRegExp(value)
			? { value }
			: {
					issues: [{ message: `Expected RegExp, got ${getValueKind(value)}` }],
				};
	}
}

/**
 * Schema for promises.
 *
 * @remarks
 * The window that receives the promise checks the value it resolves to, so a
 * bad value rejects the promise and not the update or the call that carried it.
 *
 * @typeParam T - The value's type after its schema.
 * @typeParam I - The value's type as input.
 *
 * @public
 */
export class PromiseSchema<T, I = T> extends PropSchema<
	Promise<T>,
	Promise<I>
> {
	/** @internal */
	readonly _functionChecks: FunctionChecks;
	/** @internal */
	readonly _isAwaited = true;

	constructor(value: StandardSchemaV1<I, T>) {
		super();
		if (!isStandardSchema(value))
			throw new ForgeFrameError(
				"VALIDATION",
				"prop.promise() needs the schema of its value; use prop.any() for any value",
			);
		this._functionChecks = new FunctionChecks({ args: [], returns: value });
	}

	/** @internal */
	protected _validate(value: unknown): StandardSchemaV1Result<Promise<T>> {
		return isPromise(value)
			? { value: value as Promise<T> }
			: {
					issues: [{ message: `Expected Promise, got ${getValueKind(value)}` }],
				};
	}
}
