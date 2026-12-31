/**
 * @packageDocumentation
 * Props normalization, validation, and delivery policy.
 *
 * @remarks
 * Each defined prop's schema is the single source of its presence, default,
 * and value: normalization runs the schema on the supplied value, including
 * `undefined` for an omitted prop. Delivery policy decides which normalized
 * props reach a host through postMessage, the query string, or a POST body.
 */

import { ForgeFrameError } from "../errors";
import type { PropDefinition, PropDelivery } from "../types/props";
import { stringifyForWire } from "../utils/json";
import { hasOwnDeclaredField } from "../utils/own-field";
import {
	dateToIso,
	isDate,
	isError,
	isObjectRecord,
	isPlainObject,
	isPromise,
	isRegExp,
} from "../utils/realm-values";
import { assertAdmissible, handlePromises } from "../utils/wire-value";
import { matchOrigin } from "../window/helpers";
import { SELF_ACCEPTANCE_MIGRATIONS } from "./definition-checks";
import { countDoubts, PropSchema } from "./prop/base";
import {
	isStandardSchema,
	runSchema,
	type StandardSchemaV1,
	validateWithSchema,
} from "./schema";

interface CompiledPropDefinition {
	key: string;
	definition: PropDefinition;
}

const compiledPropDefinitionsCache = new WeakMap<
	object,
	readonly CompiledPropDefinition[]
>();

/**
 * Compares a schema's input and output structurally.
 *
 * @param ancestors - The output paired with each input object on the current
 * path. A cycle must lead back to that output.
 * @param matched - The outputs each input object already matched. An input
 * object shared by several fields can match a separate copy for each.
 */
function schemaOutputMatchesInput(
	input: unknown,
	output: unknown,
	ancestors = new WeakMap<object, object>(),
	matched = new WeakMap<object, WeakSet<object>>(),
): boolean {
	if (Object.is(input, output)) {
		return true;
	}

	if (!isObjectRecord(input) || !isObjectRecord(output)) {
		return false;
	}

	if (isDate(input) || isDate(output)) {
		return (
			isDate(input) &&
			isDate(output) &&
			Object.is(input.getTime(), output.getTime())
		);
	}

	if (input instanceof URL || output instanceof URL) {
		return (
			input instanceof URL &&
			output instanceof URL &&
			input.href === output.href
		);
	}

	const inputIsArray = Array.isArray(input);
	if (inputIsArray !== Array.isArray(output)) {
		return false;
	}

	const inputPrototype = Object.getPrototypeOf(input) as object | null;
	const outputPrototype = Object.getPrototypeOf(output) as object | null;
	if (
		inputPrototype !== outputPrototype &&
		!(
			inputPrototype !== null &&
			outputPrototype !== null &&
			isPlainObject(input) &&
			isPlainObject(output)
		)
	) {
		return false;
	}

	if (!inputIsArray && !isPlainObject(input)) {
		return false;
	}

	const ancestorOutput = ancestors.get(input);
	if (ancestorOutput) {
		return ancestorOutput === output;
	}
	const matchedOutputs = matched.get(input) ?? new WeakSet<object>();
	if (matchedOutputs.has(output)) {
		return true;
	}
	ancestors.set(input, output);

	const inputKeys = Reflect.ownKeys(input);
	const outputKeys = Reflect.ownKeys(output);
	if (inputKeys.length !== outputKeys.length) {
		return false;
	}

	for (const key of inputKeys) {
		const inputDescriptor = Object.getOwnPropertyDescriptor(input, key);
		const outputDescriptor = Object.getOwnPropertyDescriptor(output, key);
		if (
			!inputDescriptor ||
			!outputDescriptor ||
			!("value" in inputDescriptor) ||
			!("value" in outputDescriptor) ||
			!schemaOutputMatchesInput(
				inputDescriptor.value,
				outputDescriptor.value,
				ancestors,
				matched,
			)
		) {
			return false;
		}
	}

	// A mismatch ends the whole comparison, so only a match needs recording.
	ancestors.delete(input);
	matched.set(input, matchedOutputs.add(output));
	return true;
}

function getCompiledPropDefinitions(
	definitions: object,
): readonly CompiledPropDefinition[] {
	const cached = compiledPropDefinitionsCache.get(definitions);
	if (cached) {
		return cached;
	}

	const compiledDefinitions = Object.entries(definitions)
		.filter(([, definition]) => definition !== undefined)
		.map(([key, definition]) => ({
			key,
			definition: (isStandardSchema(definition)
				? { schema: definition }
				: definition) as PropDefinition,
		}));

	compiledPropDefinitionsCache.set(definitions, compiledDefinitions);
	return compiledDefinitions;
}

/** Reads a supplied own value, treating an absent key as `undefined`. */
function readSuppliedProp(props: object, key: string): unknown {
	return Object.hasOwn(props, key)
		? (props as Record<string, unknown>)[key]
		: undefined;
}

/**
 * Keeps the wire fields a host expects: fields for declared props delivered
 * to this host. Undeclared fields, including those for definition entries set
 * to `undefined`, are dropped, so no unvalidated value reaches host state.
 * @internal
 */
export function selectExpectedFields<T extends Record<string, unknown>>(
	props: T,
	deliveredDefinitions: object,
): T {
	return Object.fromEntries(
		Object.entries(props).filter(([key]) =>
			Object.hasOwn(deliveredDefinitions, key),
		),
	) as T;
}

/**
 * Outcome of validating a normalized value with its own prop schema.
 * @internal
 */
export type UnchangedValidationOutcome =
	| { status: "unchanged" }
	| { status: "changed" }
	| { status: "rejected"; issues: string };

/**
 * Validates a normalized value with its prop schema and compares the result.
 *
 * @remarks
 * Every trust boundary uses this check: normalization, the consumer's
 * rechecks, and host validation. A value is unchanged when the schema accepts
 * it and returns a structurally equal value.
 *
 * @throws Error when the schema is async
 * @internal
 */
export function validateUnchanged(
	schema: StandardSchemaV1,
	value: unknown,
	key: string,
): UnchangedValidationOutcome {
	if (schema instanceof PropSchema && schema._accepts(value))
		return { status: "unchanged" };
	const result = runSchema(schema, value, key);
	if ("issues" in result) return { status: "rejected", issues: result.issues };
	return schemaOutputMatchesInput(value, result.value)
		? { status: "unchanged" }
		: { status: "changed" };
}

/**
 * Throws when normalization finds a prop schema that does not accept its own
 * output unchanged.
 *
 * @remarks
 * Delivered and consumer-only values are rechecked with the same schema, so a
 * schema that changes the type or re-applies a transform is a definition
 * mistake, reported here with the migrations.
 */
function assertSelfAccepting(
	outcome: UnchangedValidationOutcome,
	key: string,
): void {
	if (outcome.status === "unchanged") return;
	const reason =
		outcome.status === "changed"
			? "the schema changed the value"
			: `the schema rejected it: ${outcome.issues}`;
	throw new ForgeFrameError(
		"VALIDATION",
		`Validation failed: ${key}: the prop schema must accept its own output unchanged, because ForgeFrame validates delivered values with the same schema; ${reason}. ${SELF_ACCEPTANCE_MIGRATIONS}`,
	);
}

/**
 * Throws `VALIDATION` when a trust boundary finds a value its schema rejects
 * (with the schema's issues) or changes (with `changedMessage`). Props and
 * exports share it.
 * @internal
 */
export function assertValidatesUnchanged(
	outcome: UnchangedValidationOutcome,
	changedMessage: string,
): void {
	if (outcome.status === "rejected") {
		throw new ForgeFrameError(
			"VALIDATION",
			`Validation failed: ${outcome.issues}`,
		);
	}
	if (outcome.status === "changed") {
		throw new ForgeFrameError(
			"VALIDATION",
			`Validation failed: ${changedMessage}`,
		);
	}
}

/**
 * Converts one value with its schema, which must accept its own output
 * unchanged. Props, callback arguments and callback results share this rule.
 *
 * @param key - Names the value in error messages
 * @throws ForgeFrameError `VALIDATION`
 * @internal
 */
export function normalizeValue(
	schema: StandardSchemaV1,
	value: unknown,
	key: string,
): unknown {
	const doubts = countDoubts();
	const normalized = validateWithSchema(schema, value, key);
	if (!(schema instanceof PropSchema) || countDoubts() !== doubts)
		assertSelfAccepting(validateUnchanged(schema, normalized, key), key);
	return normalized;
}

/**
 * Reads the schema a prop is declared with, in the direct or wrapped form.
 * @internal
 */
export function getPropSchema(
	definitions: object,
	key: string,
): StandardSchemaV1 | undefined {
	return getCompiledPropDefinitions(definitions).find(
		(compiled) => compiled.key === key,
	)?.definition.schema;
}

/**
 * Props that 0.x called itself, each with the event that replaced it, so they
 * can be retired in one place.
 */
const LIFECYCLE_PROP_EVENTS: Readonly<Record<string, string>> = {
	onRender: "render",
	onPrerender: "prerender",
	onPrerendered: "prerendered",
	onRendered: "rendered",
	onDisplay: "rendered",
	onClose: "close",
	onDestroy: "closed",
	onError: "error",
	onProps: "props",
	onResize: "resize",
	onFocus: "focus",
};

/** The 0.x props that are options of `create()` now, by old name. */
const OPTION_PROPS: Readonly<Record<string, string>> = {
	cspNonce: "cspNonce",
	timeout: "initTimeout",
	dimensions: "dimensions",
};

/**
 * Says what to do about an undeclared prop. Declaring an old lifecycle prop
 * would only hide that nothing calls it, and declaring `cspNonce` would send
 * the nonce to the host.
 */
function describeUndeclaredFix(name: string): string {
	if (Object.hasOwn(LIFECYCLE_PROP_EVENTS, name))
		return `ForgeFrame no longer calls it: use instance.event.on("${LIFECYCLE_PROP_EVENTS[name]}", handler). Declare it only if the host calls it.`;
	if (Object.hasOwn(OPTION_PROPS, name))
		return `ForgeFrame reads it from the ${OPTION_PROPS[name]} option of create(). Declare it only if the host needs it.`;
	return "Add it to the props of create(), or do not pass it.";
}

/**
 * Converts supplied inputs to normalized props with each defined schema.
 *
 * @remarks
 * An omitted prop is validated as `undefined`, so a schema that rejects
 * `undefined` makes the prop required and a schema default supplies its
 * fallback. An undeclared input rejects unless it is `undefined`: a page that
 * passes one gets no other sign that it has no effect, and a later release can
 * then reserve a new name without taking it from a page.
 *
 * @param input - Supplied schema inputs
 * @param definitions - Prop definitions
 * @param keys - Keys to normalize; every defined key when omitted
 * @returns Normalized values for the selected keys
 * @throws ForgeFrameError `VALIDATION` for an undeclared input, or with the
 * schema's "Validation failed" message
 *
 * @internal
 */
export function normalizeProps(
	input: Readonly<Record<string, unknown>>,
	definitions: object,
	keys?: ReadonlySet<string>,
): Record<string, unknown> {
	const undeclared = Object.keys(input).find(
		(key) => input[key] !== undefined && !hasOwnDeclaredField(definitions, key),
	);
	if (undeclared !== undefined) {
		throw new ForgeFrameError(
			"VALIDATION",
			`Prop "${undeclared}" is not declared by the component. ${describeUndeclaredFix(undeclared)}`,
		);
	}
	const result: Record<string, unknown> = {};
	for (const compiled of getCompiledPropDefinitions(definitions)) {
		if (keys && !keys.has(compiled.key)) continue;
		result[compiled.key] = normalizeValue(
			compiled.definition.schema,
			readSuppliedProp(input, compiled.key),
			compiled.key,
		);
	}
	return result;
}

/**
 * Rechecks supplied schema inputs without replacing normalized values.
 *
 * @remarks
 * Supplied objects stay referenced by the caller, so a later mutation can make
 * an input invalid after it was normalized.
 *
 * @internal
 */
export function revalidatePropInputs(
	input: Readonly<Record<string, unknown>>,
	definitions: object,
	keys: ReadonlySet<string>,
): void {
	for (const { key, definition } of getCompiledPropDefinitions(definitions)) {
		if (keys.has(key)) validateWithSchema(definition.schema, input[key], key);
	}
}

/**
 * Validates already-normalized props at a consumer or host trust boundary.
 *
 * @remarks
 * Each defined prop, including an absent one, must pass its schema unchanged.
 * A consumer update skips the keys it has just normalized, because
 * normalization already ran the same check on them.
 *
 * @param excluded - Keys already checked by normalization
 * @internal
 */
export function validateNormalizedProps(
	props: Readonly<Record<string, unknown>>,
	definitions: object,
	excluded?: ReadonlySet<string>,
): void {
	for (const { key, definition } of getCompiledPropDefinitions(definitions)) {
		if (excluded?.has(key)) continue;
		assertValidatesUnchanged(
			validateUnchanged(definition.schema, readSuppliedProp(props, key), key),
			`${key}: value no longer matches its normalized schema output`,
		);
	}
}

/**
 * Adds the defaults of props that were not delivered. The host can declare a
 * prop that the consumer does not know yet, or for which the consumer has no
 * default. A prop whose schema returns `undefined` stays absent.
 *
 * @param receive - Gives a default the form in which the host uses it
 * @throws ForgeFrameError `VALIDATION` when a missing prop is required
 * @internal
 */
export function applyMissingDefaults(
	props: Readonly<Record<string, unknown>>,
	definitions: object,
	receive: (value: unknown, schema: StandardSchemaV1) => unknown,
): Record<string, unknown> {
	const complete = { ...props };
	for (const { key, definition } of getCompiledPropDefinitions(definitions)) {
		if (readSuppliedProp(props, key) !== undefined) continue;
		const value = normalizeValue(definition.schema, undefined, key);
		if (value !== undefined) complete[key] = receive(value, definition.schema);
	}
	return complete;
}

/**
 * Observed facts about the host a prop would be delivered to.
 * @internal
 */
export interface PropDeliveryTarget {
	/** The host origin, as verified by the browser or pinned by the URL */
	hostOrigin: string;
	/** Whether the host is verified to share the consumer's origin */
	sameOrigin: boolean;
}

/**
 * Describes a host from its origin and the consumer's origin.
 *
 * @remarks
 * Both sides use this rule, so they agree on whether a host is same-origin.
 * An opaque (`"null"`) origin is never same-origin.
 *
 * @internal
 */
export function createDeliveryTarget(
	hostOrigin: string,
	consumerOrigin: string,
): PropDeliveryTarget {
	return {
		hostOrigin,
		sameOrigin: hostOrigin !== "null" && hostOrigin === consumerOrigin,
	};
}

/**
 * Decides whether a prop reaches a host.
 *
 * @remarks
 * The same decision governs bootstrap and update snapshots, the initial query
 * string and POST body, and which props a host expects to receive.
 *
 * @internal
 */
export function isPropDelivered(
	definition: Pick<PropDefinition, "sendToHost" | "deliverTo">,
	target: PropDeliveryTarget,
): boolean {
	if (definition.sendToHost === false) return false;
	const deliverTo: PropDelivery | undefined = definition.deliverTo;
	if (deliverTo === undefined) return true;
	if (deliverTo === "same-origin") return target.sameOrigin;
	return matchOrigin(deliverTo, target.hostOrigin);
}

/**
 * Selects the definitions whose props a host receives.
 *
 * @internal
 */
export function getDeliveredPropDefinitions<D extends object>(
	definitions: D,
	target: PropDeliveryTarget,
): Partial<D> {
	return Object.fromEntries(
		getCompiledPropDefinitions(definitions)
			.filter(({ definition }) => isPropDelivered(definition, target))
			.map(({ key }) => [key, definitions[key as keyof D]]),
	) as Partial<D>;
}

/**
 * Marks the promises in props that wait to be sent as handled. A prop that never
 * leaves this window is not read, so its rejections stay the page's own.
 *
 * @internal
 */
export function handlePropPromises(
	props: Readonly<Record<string, unknown>>,
	definitions: object,
): void {
	for (const { key, definition } of getCompiledPropDefinitions(definitions))
		if (definition.sendToHost !== false) handlePromises(props[key]);
}

/**
 * Selects the normalized props delivered to a host.
 *
 * @throws ForgeFrameError `VALIDATION` for a delivered value that JSON would
 * change, such as a `Map` or an array with an `undefined` entry or a hole
 *
 * @internal
 */
export function getPropsForHost(
	props: Readonly<Record<string, unknown>>,
	definitions: object,
	target: PropDeliveryTarget,
): Record<string, unknown> {
	const result: Record<string, unknown> = {};
	for (const { key, definition } of getCompiledPropDefinitions(definitions)) {
		if (!isPropDelivered(definition, target)) continue;
		assertAdmissible(props[key], [key]);
		result[key] = props[key];
	}
	return result;
}

/**
 * Checks delivered values before render resources exist or an update commits.
 *
 * @internal
 */
export function validatePropsForHostTransport(
	props: Readonly<Record<string, unknown>>,
	definitions: object,
	target: PropDeliveryTarget,
): void {
	getPropsForHost(props, definitions, target);
}

/**
 * Builds the initial request's parameters for props marked by `option`.
 *
 * @remarks
 * The host is not loaded yet, so it cannot be verified as same-origin:
 * `deliverTo: 'same-origin'` props are never sent in the initial request.
 * Delivery policy runs before encoding.
 *
 * @param hostOrigin - Origin of the pinned host URL
 * @internal
 */
export function propsToRequestParams(
	props: Readonly<Record<string, unknown>>,
	definitions: object,
	hostOrigin: string,
	option: "queryParam" | "bodyParam",
): URLSearchParams {
	const params = new URLSearchParams();

	for (const { key, definition } of getCompiledPropDefinitions(definitions)) {
		const parameter = definition[option];
		if (!parameter) continue;
		if (!isPropDelivered(definition, { hostOrigin, sameOrigin: false }))
			continue;

		const paramValue = serializePropParameter(props[key]);
		if (paramValue === undefined) continue;
		params.set(typeof parameter === "string" ? parameter : key, paramValue);
	}

	return params;
}

/**
 * Encodes an admitted query/body value. Dates use their ISO string, other
 * objects JSON, and other values string conversion; `undefined`, `null`,
 * functions, invalid dates, and objects whose JSON encoding is `undefined` are
 * omitted.
 */
function serializePropParameter(value: unknown): string | undefined {
	if (value === undefined || value === null || typeof value === "function")
		return undefined;
	if (isDate(value)) return dateToIso(value) ?? undefined;
	return typeof value === "object"
		? stringifyForWire(value, "a URL or body parameter", writeParameterValue)
		: String(value);
}

/**
 * Replaces what a nested Date's `toJSON()` returned, which a site can change,
 * and refuses what only a message can carry.
 */
function writeParameterValue(
	this: Record<string, unknown>,
	key: string,
	value: unknown,
): unknown {
	const original = this[key];
	if (isDate(original)) return dateToIso(original);
	const kind = isError(original)
		? "an Error"
		: isRegExp(original)
			? "a RegExp"
			: isPromise(original) && "a promise";
	if (kind)
		throw new ForgeFrameError(
			"VALIDATION",
			`Cannot send a URL or body parameter with ${kind} in it. Send plain data instead, or leave out queryParam and bodyParam.`,
		);
	return value;
}
