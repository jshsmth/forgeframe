import { ForgeFrameError } from "../../errors";
import {
	isCrossOriginObject,
	isNonArrayObject,
	isPlainObject,
} from "../../utils/realm-values";
import { isDataless, isUnsendable } from "../../utils/wire-value";
import type {
	InferSchemaInput,
	InferSchemaValue,
	InferTupleInputShape,
	InferTupleShape,
} from "./base";
import {
	assertNestedSchema,
	defineDataProperty,
	Failure,
	fail,
	findFailedSchemaCheck,
	getValueKind,
	PropSchema,
	RefinableSchema,
	toPropSchema,
} from "./base";
import { doubtOutput } from "./self-acceptance";

type NestedSchema = PropSchema<unknown, unknown>;

/** Array length refinements run minimums, then maximums. */
const ARRAY_MIN_LENGTH_RANK = 0;
const ARRAY_MAX_LENGTH_RANK = 1;

/**
 * Schema for array props whose items are validated by an item schema.
 *
 * @remarks
 * Create it with `prop.array(item)`. Use `prop.any<T[]>()` for an array whose
 * items are deliberately unchecked.
 *
 * @typeParam T - Normalized array item type.
 * @typeParam I - Array item input type.
 *
 * @public
 */
export class ArraySchema<T = unknown, I = T> extends RefinableSchema<
	T[],
	I[],
	number
> {
	/** @internal */
	readonly _item: PropSchema<T, I>;
	private readonly _runnable: PropSchema<T, unknown>;

	constructor(item: PropSchema<T, I>) {
		super();
		assertNestedSchema(
			item,
			"prop.array(item) requires an item schema. Use prop.any<T[]>() for an array whose items are deliberately unchecked.",
		);
		this._item = item;
		this._runnable = toPropSchema(item);
	}

	/** @internal */
	protected _validate(value: unknown): T[] | Failure {
		if (!Array.isArray(value))
			return fail(`Expected array, got ${typeof value}`);
		return (
			findFailedSchemaCheck(this._checks, value.length) ??
			validateItems(value, () => this._runnable)
		);
	}

	/** @internal */
	protected override _matches(value: unknown): boolean | undefined {
		if (
			!Array.isArray(value) ||
			findFailedSchemaCheck(this._checks, value.length)
		)
			return false;
		return itemsMatch(value, () => this._runnable);
	}

	/**
	 * Requires a minimum array length.
	 *
	 * @param length - Minimum number of items.
	 * @returns A cloned array schema with the minimum length constraint.
	 */
	min(length: number): ArraySchema<T, I> {
		return this._withCheck({
			rank: ARRAY_MIN_LENGTH_RANK,
			message: `Array must have at least ${length} items`,
			test: (itemCount) => itemCount >= length,
		});
	}

	/**
	 * Requires a maximum array length.
	 *
	 * @param length - Maximum number of items.
	 * @returns A cloned array schema with the maximum length constraint.
	 */
	max(length: number): ArraySchema<T, I> {
		return this._withCheck({
			rank: ARRAY_MAX_LENGTH_RANK,
			message: `Array must have at most ${length} items`,
			test: (itemCount) => itemCount <= length,
		});
	}

	/**
	 * Requires a non-empty array.
	 *
	 * @returns A cloned array schema that also requires at least 1 item.
	 */
	nonempty(): ArraySchema<T, I> {
		return this.min(1);
	}
}

/**
 * Schema for tuple props with fixed-length positional validation.
 *
 * @remarks
 * Tuple schemas validate both the array length and each positional item schema.
 *
 * @typeParam S - Tuple of item schema definitions.
 *
 * @public
 */
export class TupleSchema<
	S extends readonly PropSchema<unknown, unknown>[] = [],
> extends PropSchema<InferTupleShape<S>, InferTupleInputShape<S>> {
	/** @internal */
	readonly _fields: S;
	private readonly _runnables: readonly NestedSchema[];

	constructor(schemas: S) {
		super();
		for (let index = 0; index < schemas.length; index++) {
			assertNestedSchema(
				schemas[index],
				`prop.tuple() requires a schema at position ${index}. Use prop.any() for a value that is deliberately unchecked.`,
			);
		}
		// Not copied: prop.tuple() collects its arguments into a new array.
		this._fields = schemas;
		this._runnables = schemas.map(toPropSchema);
	}

	/** @internal */
	protected _validate(value: unknown): InferTupleShape<S> | Failure {
		if (!Array.isArray(value))
			return fail(`Expected tuple, got ${getValueKind(value)}`);
		const { length } = this._fields;
		if (value.length !== length)
			return fail(`Expected tuple of length ${length}, got ${value.length}`);
		return validateItems(
			value,
			(index) => this._runnables[index] as NestedSchema,
		) as InferTupleShape<S> | Failure;
	}

	/** @internal */
	protected override _matches(value: unknown): boolean | undefined {
		if (!Array.isArray(value) || value.length !== this._fields.length)
			return false;
		return itemsMatch(value, (index) => this._runnables[index] as NestedSchema);
	}
}

/**
 * Infers the output type from an object shape definition.
 *
 * @remarks
 * Exported so declaration files can name the type `prop.object()` returns.
 *
 * @typeParam S - Object shape definition.
 *
 * @public
 */
export type InferObjectShape<
	S extends Record<string, PropSchema<unknown, unknown>>,
> = {
	[K in keyof S as K extends OptionalObjectOutputKeys<S>
		? never
		: K]: InferSchemaValue<S[K]>;
} & {
	[K in keyof S as K extends OptionalObjectOutputKeys<S>
		? K
		: never]?: InferSchemaValue<S[K]>;
};

/** Keys whose normalized field values can be omitted. @internal */
type OptionalObjectOutputKeys<
	S extends Record<string, PropSchema<unknown, unknown>>,
> = {
	[K in keyof S]-?: undefined extends InferSchemaValue<S[K]> ? K : never;
}[keyof S];

/** Keys whose field schemas accept omission. @internal */
type OptionalObjectInputKeys<
	S extends Record<string, PropSchema<unknown, unknown>>,
> = {
	[K in keyof S]-?: undefined extends InferSchemaInput<S[K]> ? K : never;
}[keyof S];

/**
 * Infers the accepted input object from an object shape definition.
 *
 * @remarks
 * Exported so declaration files can name the type `prop.object()` returns.
 *
 * @typeParam S - Object shape definition.
 * @public
 */
export type InferObjectInputShape<
	S extends Record<string, PropSchema<unknown, unknown>>,
> = {
	[K in Exclude<keyof S, OptionalObjectInputKeys<S>>]: InferSchemaInput<S[K]>;
} & {
	[K in OptionalObjectInputKeys<S>]?: InferSchemaInput<S[K]>;
};

/**
 * Schema for object props whose fields are validated by a shape.
 *
 * @remarks
 * Create it with `prop.object(shape)`. Unknown keys are preserved; use
 * {@link ObjectSchema.strict} to reject keys that are not in the shape. Use
 * `prop.record(value)` for dictionaries, or `prop.any<T>()` for an object that
 * is deliberately unchecked.
 *
 * @typeParam T - Normalized object type.
 * @typeParam I - Object input type.
 *
 * @public
 */
export class ObjectSchema<
	T extends object = Record<string, unknown>,
	I extends object = T,
> extends PropSchema<T, I> {
	/** @internal */
	readonly _fields: Record<string, NestedSchema>;
	private readonly _shape: CompiledShape;
	private _strict = false;

	constructor(shape: Record<string, PropSchema<unknown, unknown>>) {
		super();
		if (!isNonArrayObject(shape)) {
			throw new ForgeFrameError(
				"VALIDATION",
				"prop.object(shape) requires a shape. Use prop.record(value) for dictionaries, or prop.any<T>() for an object that is deliberately unchecked.",
			);
		}
		for (const [field, schema] of Object.entries(shape)) {
			assertNestedSchema(
				schema,
				`prop.object(shape) requires a schema for "${field}". Use prop.any() for a field that is deliberately unchecked.`,
			);
		}
		this._fields = { ...shape };
		this._shape = compileShape(this._fields);
	}

	/** @internal */
	protected _validate(value: unknown): T | Failure {
		if (!isNonArrayObject(value))
			return fail(
				`Expected object, got ${Array.isArray(value) ? "array" : typeof value}`,
			);

		const failure = this._checkObject(value);
		if (failure) return failure;
		return validateFields(value, this._shape) as T | Failure;
	}

	/** Checks the object itself, without running a field's schema. */
	private _checkObject(value: Record<string, unknown>): Failure | undefined {
		const failure = checkFlattenableObject(value, this._fields);
		if (failure || !this._strict) return failure;
		const unknownKey = Object.keys(value).find(
			(key) => !Object.hasOwn(this._fields, key),
		);
		return unknownKey === undefined
			? undefined
			: fail(`Unknown key: ${unknownKey}`).at(unknownKey);
	}

	/** @internal */
	protected override _matches(value: unknown): boolean | undefined {
		if (!isNonArrayObject(value) || this._checkObject(value)) return false;
		return fieldsMatch(value, this._shape);
	}

	/**
	 * Rejects objects with keys not present in the configured shape.
	 *
	 * @returns A cloned object schema that rejects unknown keys.
	 */
	strict(): ObjectSchema<T, I> {
		const clone = this._clone();
		clone._strict = true;
		return clone;
	}
}

/**
 * Schema for string-keyed record objects with value validation.
 *
 * @remarks
 * Record schemas accept plain objects and validate every enumerable string-keyed
 * value with the supplied value schema.
 *
 * @typeParam T - Normalized record value type.
 * @typeParam I - Record value input type.
 *
 * @public
 */
export class RecordSchema<T = unknown, I = T> extends PropSchema<
	Record<string, T>,
	Record<string, I>
> {
	/** @internal */
	readonly _item: PropSchema<T, I>;
	private readonly _runnable: PropSchema<T, unknown>;

	constructor(schema: PropSchema<T, I>) {
		super();
		assertNestedSchema(
			schema,
			"prop.record(value) requires a value schema. Use prop.any<Record<string, T>>() for a record whose values are deliberately unchecked.",
		);
		this._item = schema;
		this._runnable = toPropSchema(schema);
	}

	/** @internal */
	protected _validate(value: unknown): Record<string, T> | Failure {
		if (!isPlainObject(value))
			return fail(`Expected record object, got ${getValueKind(value)}`);
		const output: Record<string, T> = {};
		for (const [key, entry] of Object.entries(value)) {
			const field = this._runnable._validateNested(entry);
			if (field instanceof Failure) return field.at(key);
			defineDataProperty(output, key, field);
		}
		return output;
	}

	/** @internal */
	protected override _matches(value: unknown): boolean | undefined {
		return (
			isNonArrayObject(value) && fieldsMatch(value, NO_SHAPE, this._runnable)
		);
	}
}

/** An object's declared fields, in the forms that its validation reads. */
interface CompiledShape {
	fields: Record<string, NestedSchema>;
	names: readonly string[];
	schemas: readonly NestedSchema[];
	/** Every declared field in order, unset, for outputs to start from. */
	blank: Record<string, unknown>;
}

function compileShape(fields: Record<string, NestedSchema>): CompiledShape {
	const names = Object.keys(fields);
	const blank: Record<string, unknown> = {};
	for (const name of names) defineDataProperty(blank, name, undefined);
	return {
		fields,
		names,
		schemas: Object.values(fields).map(toPropSchema),
		blank,
	};
}

/** The shape of a record, whose fields all share one schema. */
const NO_SHAPE = /* @__PURE__ */ compileShape({});

/** Copies an array through the schema of each entry. */
function validateItems<T>(
	value: unknown[],
	schemaAt: (index: number) => PropSchema<T, unknown>,
): T[] | Failure {
	const output: T[] = [];
	for (let index = 0; index < value.length; index++) {
		const item = schemaAt(index)._validateNested(value[index]);
		if (item instanceof Failure) return item.at(index);
		output.push(item);
	}
	return output;
}

/**
 * Whether reading a field gives the value its descriptor holds. A getter does
 * not, and is not run; a `Proxy` can answer the two differently.
 */
function isPlainField(
	owner: object,
	key: PropertyKey,
	field: PropertyDescriptor | undefined,
): field is PropertyDescriptor {
	return (
		field !== undefined &&
		"value" in field &&
		Object.is((owner as Record<PropertyKey, unknown>)[key], field.value)
	);
}

/**
 * Whether copying an array through its schemas would give an equal one. A hole,
 * a getter or a field beside the entries is left to a real comparison.
 */
function itemsMatch(
	value: unknown[],
	schemaAt: (index: number) => NestedSchema,
): boolean | undefined {
	for (let index = 0; index < value.length; index++) {
		const entry = Object.getOwnPropertyDescriptor(value, index);
		if (!isPlainField(value, index, entry)) return undefined;
		const accepts = schemaAt(index)._accepts(entry.value);
		if (!accepts) return accepts;
	}
	return Object.getPrototypeOf(value) === Array.prototype &&
		Reflect.ownKeys(value).length === value.length + 1
		? true
		: undefined;
}

/** Built-ins whose content is not in their own fields, by `Object.prototype.toString` text. */
const OPAQUE_OBJECT_TAGS: ReadonlySet<string> = new Set([
	"[object Map]",
	"[object Set]",
	"[object WeakMap]",
	"[object WeakSet]",
	"[object Promise]",
	"[object RegExp]",
]);

/**
 * Refuses objects that copying by field would change: built-ins that would
 * become `{}`, and objects whose inherited `toJSON()` would be lost, sending
 * the fields it may hide. An own `toJSON` field is copied with the others.
 */
function checkFlattenableObject(
	value: object,
	shape: Record<string, NestedSchema>,
): Failure | undefined {
	if (isCrossOriginObject(value))
		return fail("Expected object, got another site's window");
	const tag = Object.prototype.toString.call(value);
	if (OPAQUE_OBJECT_TAGS.has(tag))
		return fail(`Expected object, got ${tag.slice(8, -1)}`);
	if (
		"toJSON" in value &&
		!Object.hasOwn(value, "toJSON") &&
		!Object.hasOwn(shape, "toJSON") &&
		typeof value.toJSON === "function"
	)
		return fail(
			"Expected object without a toJSON() method. Pass its toJSON() result, or use prop.any() to send that result unchecked",
		);
	return undefined;
}

/** Whether an object has none of the shape's fields and cannot cross itself. */
function isDatalessInput(
	obj: Record<string, unknown>,
	shape: Record<string, PropSchema<unknown, unknown>>,
): boolean {
	return (
		isDataless(obj) &&
		!Object.keys(shape).some((key) => Object.hasOwn(obj, key))
	);
}

/**
 * Copies an object through its field schemas, in definition order, then its
 * undeclared fields. The output starts from `blank`, because setting fields it
 * already has is faster and cannot reach a setter on `Object.prototype`.
 */
function validateFields(
	value: Record<string, unknown>,
	{ fields, names, schemas, blank }: CompiledShape,
): Record<string, unknown> | Failure {
	let output = { ...blank };
	let missing: string[] | undefined;
	for (let index = 0; index < names.length; index++) {
		const name = names[index] as string;
		const field = (schemas[index] as NestedSchema)._validateNested(
			Object.hasOwn(value, name) ? value[name] : undefined,
		);
		if (field instanceof Failure) return field.at(name);
		if (field !== undefined) output[name] = field;
		else if (!Object.hasOwn(value, name)) {
			missing ??= [];
			missing.push(name);
		}
	}
	if (missing) output = omitFields(output, missing);

	const keys = Object.keys(value);
	for (let index = 0; index < keys.length; index++) {
		const key = keys[index] as string;
		// A strict schema has already rejected keys outside the shape.
		if (key !== names[index] && !Object.hasOwn(fields, key))
			defineDataProperty(output, key, value[key]);
	}
	if (
		keys.length === 0 ? isDatalessInput(value, fields) : isUnsendable(value)
	) {
		// Its copy would be sent without its data instead of being rejected.
		doubtOutput();
		return value;
	}
	return output;
}

/** Copies the other fields, because an object is slow after a `delete`. */
function omitFields(
	source: Record<string, unknown>,
	omitted: readonly string[],
): Record<string, unknown> {
	const output: Record<string, unknown> = {};
	for (const name of Object.keys(source))
		if (!omitted.includes(name)) defineDataProperty(output, name, source[name]);
	return output;
}

/**
 * Whether copying an object through its schemas would give an equal one. A
 * prototype, a getter or a field that the copy would lose is left to a real
 * comparison.
 *
 * @param rest - The schema of undeclared fields, if they have one
 */
function fieldsMatch(
	value: Record<string, unknown>,
	{ fields, names, schemas }: CompiledShape,
	rest?: NestedSchema,
): boolean | undefined {
	if (!isPlainObject(value) || Object.getPrototypeOf(value) === null)
		return undefined;
	for (let index = 0; index < names.length; index++) {
		const name = names[index] as string;
		const field = Object.getOwnPropertyDescriptor(value, name);
		if (field && !isPlainField(value, name, field)) return undefined;
		const accepts = (schemas[index] as NestedSchema)._accepts(field?.value);
		if (!accepts) return accepts;
	}
	if (Object.getOwnPropertySymbols(value).length > 0) return undefined;
	const keys = Object.getOwnPropertyNames(value);
	for (let index = 0; index < keys.length; index++) {
		const key = keys[index] as string;
		if (key === names[index] || Object.hasOwn(fields, key)) continue;
		const field = Object.getOwnPropertyDescriptor(value, key);
		if (!field?.enumerable || !isPlainField(value, key, field))
			return undefined;
		const accepts = !rest || rest._accepts(field.value);
		if (!accepts) return accepts;
	}
	return true;
}
