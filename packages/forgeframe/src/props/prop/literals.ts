import { ForgeFrameError } from "../../errors";
import type { StandardSchemaV1Issue, StandardSchemaV1Result } from "../schema";
import type { InferSchemaInput, InferSchemaValue } from "./base";
import { assertNestedSchema, PropSchema, validateSchemaSync } from "./base";

/**
 * Formats a value for a message without invoking user serialization code, so a
 * rejected cyclic object, `BigInt` or custom encoder cannot throw and stop a
 * union from trying its later branches.
 */
function formatValue(value: unknown): string {
	if (typeof value === "string") return JSON.stringify(value);
	// Not JSON, which writes NaN and Infinity as null.
	if (typeof value === "number" || typeof value === "boolean") {
		return String(value);
	}
	if (typeof value === "bigint") return `${value}n`;
	return typeof value;
}

/**
 * Schema for literal value props.
 *
 * @remarks
 * Literal schemas accept only the exact string, number, or boolean value supplied
 * to `prop.literal()`.
 *
 * @typeParam T - Literal type.
 *
 * @public
 */
export class LiteralSchema<
	T extends string | number | boolean,
> extends PropSchema<T> {
	private _value: T;

	constructor(value: T) {
		super();
		this._value = value;
	}

	/** @internal */
	protected _validate(value: unknown): StandardSchemaV1Result<T> {
		if (value !== this._value) {
			return {
				issues: [
					{
						message: `Expected ${formatValue(this._value)}, got ${formatValue(value)}`,
					},
				],
			};
		}

		return { value: value as T };
	}

	/** @internal */
	protected _clone(): LiteralSchema<T> {
		return this._copyBaseTo(new LiteralSchema(this._value));
	}
}

/**
 * Schema for enum/union value props.
 *
 * @remarks
 * Enum schemas accept one of the provided string or number values.
 *
 * @typeParam T - Union of allowed values.
 *
 * @public
 */
export class EnumSchema<T extends string | number> extends PropSchema<T> {
	private _values: readonly T[];

	constructor(values: readonly T[]) {
		super();
		// Copy own values, so a shadowed iterator or null prototype cannot change
		// the snapshot.
		this._values = Object.assign([], values);
	}

	/** @internal */
	protected _validate(value: unknown): StandardSchemaV1Result<T> {
		if (!this._values.includes(value as T)) {
			return {
				issues: [
					{
						message: `Expected one of [${this._values.map(formatValue).join(", ")}], got ${formatValue(value)}`,
					},
				],
			};
		}

		return { value: value as T };
	}

	/** @internal */
	protected _clone(): EnumSchema<T> {
		return this._copyBaseTo(new EnumSchema(this._values));
	}
}

/**
 * Schema that accepts values matching any one of several sub-schemas.
 *
 * @remarks
 * Branches are tried in order and the first successful branch provides the
 * returned value. `null` and `undefined` are passed to branches unless the union
 * itself is marked nullable, optional, or defaulted.
 *
 * @typeParam S - Tuple of union branch schemas.
 *
 * @public
 */
export class UnionSchema<
	S extends readonly [
		PropSchema<unknown, unknown>,
		...PropSchema<unknown, unknown>[],
	],
> extends PropSchema<InferSchemaValue<S[number]>, InferSchemaInput<S[number]>> {
	/** @internal */
	protected override _delegatesAbsence = true;
	private _schemas: S;

	constructor(schemas: S) {
		super();

		if (schemas.length === 0) {
			throw new ForgeFrameError(
				"VALIDATION",
				"prop.union() requires at least one schema",
			);
		}

		for (let index = 0; index < schemas.length; index++) {
			assertNestedSchema(
				schemas[index],
				`prop.union() requires a schema at position ${index}`,
			);
		}
		// Not copied: prop.union() collects its arguments into a new array.
		this._schemas = schemas;
	}

	/** @internal */
	protected _validate(
		value: unknown,
	): StandardSchemaV1Result<InferSchemaValue<S[number]>> {
		const issues: StandardSchemaV1Issue[] = [];

		for (const schema of this._schemas) {
			const result = validateSchemaSync(schema, value);
			if (!result.issues) {
				return { value: result.value as InferSchemaValue<S[number]> };
			}

			issues.push(...result.issues);
		}

		return { issues };
	}

	/** @internal */
	protected _clone(): UnionSchema<S> {
		return this._copyBaseTo(new UnionSchema(this._schemas));
	}
}
