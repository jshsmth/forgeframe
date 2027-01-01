import { ForgeFrameError } from "../../errors";
import { containsFunctionChecks } from "../function-checks";
import type { StandardSchemaV1Issue } from "../schema";
import type { InferSchemaInput, InferSchemaValue } from "./base";
import {
	assertNestedSchema,
	Failure,
	fail,
	PropSchema,
	toPropSchema,
} from "./base";
import { doubtOutput } from "./self-acceptance";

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
	protected _validate(value: unknown): T | Failure {
		// NaN is not equal to itself, and prop.enum() accepts it too.
		return value === this._value || Object.is(value, this._value)
			? (value as T)
			: fail(`Expected ${formatValue(this._value)}, got ${formatValue(value)}`);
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
	protected _validate(value: unknown): T | Failure {
		return this._values.includes(value as T)
			? (value as T)
			: fail(
					`Expected one of [${this._values.map(formatValue).join(", ")}], got ${formatValue(value)}`,
				);
	}
}

/**
 * Whether a schema only copies what it accepts. A default adds a field, a trim
 * shortens a text, and another library's schema can change anything.
 */
function isStable(schema: unknown): boolean {
	if (!(schema instanceof PropSchema) || schema._hasDefault()) return false;
	const { _trim, _item, _fields, _schemas } = schema as PropSchema<unknown> & {
		_trim?: boolean;
		_item?: unknown;
		_fields?: object;
		_schemas?: object;
	};
	return (
		!_trim &&
		(_item === undefined || isStable(_item)) &&
		[...Object.values(_fields ?? {}), ...Object.values(_schemas ?? {})].every(
			isStable,
		)
	);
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
	private readonly _schemas: readonly PropSchema<
		InferSchemaValue<S[number]>,
		unknown
	>[];
	/** Whether every branch would return any branch's output unchanged, or reject it. */
	private readonly _isStable: boolean;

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
		if (schemas.some(containsFunctionChecks)) {
			throw new ForgeFrameError(
				"VALIDATION",
				"prop.union() cannot contain prop.promise() or prop.function() with schemas",
			);
		}
		this._schemas = schemas.map(toPropSchema) as typeof this._schemas;
		this._isStable = schemas.every(isStable);
	}

	/** @internal */
	protected _validate(value: unknown): InferSchemaValue<S[number]> | Failure {
		const issues: StandardSchemaV1Issue[] = [];

		for (const schema of this._schemas) {
			const output = schema._validateNested(value);
			if (!(output instanceof Failure)) {
				// An earlier branch may accept, and change, the copy this one made.
				if (!this._isStable) doubtOutput();
				return output;
			}

			issues.push(...output.issues);
		}

		return new Failure(issues);
	}

	/** @internal */
	protected override _matches(value: unknown): boolean | undefined {
		for (const schema of this._schemas) {
			const accepts = schema._accepts(value);
			if (accepts !== false) return accepts;
		}
		return false;
	}
}
