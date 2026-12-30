/**
 * @packageDocumentation
 * Lightweight prop schema builders for ForgeFrame.
 *
 * @remarks
 * This module provides a fluent, Zod-like API for defining prop schemas.
 * All schemas implement StandardSchemaV1, enabling seamless integration with
 * ForgeFrame's validation pipeline and compatibility with external schema
 * libraries.
 */

export { type DefaultedSchemaOutput, PropSchema } from "./prop/base";
export {
	ArraySchema,
	type InferObjectInputShape,
	type InferObjectShape,
	ObjectSchema,
	RecordSchema,
	TupleSchema,
} from "./prop/composite";
export {
	type CheckedFunction,
	type CheckedFunctionInput,
	type FunctionSchemaOptions,
	prop,
} from "./prop/factory";

export {
	EnumSchema,
	LiteralSchema,
	UnionSchema,
} from "./prop/literals";
export {
	AnySchema,
	BooleanSchema,
	DateSchema,
	ErrorSchema,
	FunctionSchema,
	NumberSchema,
	PromiseSchema,
	RegExpSchema,
	StringSchema,
} from "./prop/primitives";
