/**
 * @packageDocumentation
 * `initHost()` call-shape policy.
 *
 * @remarks
 * Only the `autoResize` selector check reads the document, and a server skips
 * it, so a v1 call shape fails closed everywhere. This module also resolves
 * the component form's tag and definitions from the registry. Every error
 * names the current call shape, except the shared ones for an unknown option and
 * for a prop definition, which name the option or the prop.
 */

import { ForgeFrameError } from "../../errors";
import { EMPTY_PROP_DEFINITIONS } from "../../props/definitions";
import type { StandardSchemaV1 } from "../../props/schema";
import type { PropsDefinition } from "../../types/props";
import type { AutoResizeOptions, OriginMatcher } from "../../types/utility";
import { normalizeError } from "../../utils/error";
import { assertKnownOptions } from "../../utils/known-options";
import { assertOriginMatcher } from "../../utils/origin-pattern";
import { hasOwnDeclaredField } from "../../utils/own-field";
import { isNonArrayObject } from "../../utils/realm-values";
import { getComponentOptions } from "../component-registry";
import { assertPropDefinitionsObject } from "./reserved-props";
import type { HostPropDefinitions } from "./types";

/** The call shapes that argument errors name. */
const INIT_HOST_CALL_SHAPE =
	"initHost(Component, { consumerOrigins }) or initHost({ props, consumerOrigins })";

/**
 * Removed `initHost()` option names, each with its replacement, so they can
 * be retired in one place.
 */
const REMOVED_INIT_HOST_OPTIONS: Readonly<Record<string, string>> = {
	allowedConsumerDomains:
		'initHost() option "allowedConsumerDomains" was renamed to consumerOrigins.',
	deferInit:
		'initHost() option "deferInit" was replaced. Pass autoInit: false, then call host.init() when the host is ready.',
};

/** The options of both forms. Only the form without a component adds `props`. */
const INIT_HOST_OPTIONS: readonly string[] = [
	"consumerOrigins",
	"autoInit",
	"autoResize",
];

/** What a valid `initHost()` call starts the host with. */
export interface HostStartOptions {
	/** The tag the component form requires; absent for the tag-agnostic form. */
	componentTag?: string;
	/** The definitions the host validates with, or `"unchecked"`. */
	props: HostPropDefinitions<Record<string, unknown>>;
	/**
	 * The component's `exports` schema, checked before each export is sent;
	 * absent for the tag-agnostic form.
	 */
	exportsSchema?: StandardSchemaV1 | undefined;
	consumerOrigins: OriginMatcher;
	autoInit: boolean;
	/** What to follow, or nothing. */
	autoResize: AutoResizeOptions | undefined;
}

/** Builds an argument error that ends with the call shapes. */
function callShapeError(message: string): ForgeFrameError {
	return new ForgeFrameError(
		"VALIDATION",
		`${message} Use ${INIT_HOST_CALL_SHAPE}.`,
	);
}

/**
 * Checks the call shape and resolves what the host starts with.
 *
 * @throws ForgeFrameError `VALIDATION` for a bare call, a non-ForgeFrame component, v1
 * positional arguments, an unknown option, or an invalid option value
 */
export function readInitHostArguments(
	args: readonly unknown[],
): HostStartOptions {
	const [first, second] = args;
	if (typeof first === "function") {
		const componentOptions = getComponentOptions(first);
		if (!componentOptions) {
			throw callShapeError(
				"initHost() expects a component returned by create() as its first argument.",
			);
		}
		if (args.length > 2) {
			throw callShapeError(
				"initHost() takes a component and one options object.",
			);
		}
		const options = readInitHostOptions(second, false);
		return {
			...options,
			componentTag: componentOptions.tag,
			// A component without props declares none, so its host accepts none.
			props: (componentOptions.props ??
				EMPTY_PROP_DEFINITIONS) as PropsDefinition<Record<string, unknown>>,
			exportsSchema: componentOptions.exports,
		};
	}
	if (args.length > 1) {
		throw callShapeError(
			"initHost() no longer takes a positional allowlist; pass consumerOrigins in the options object.",
		);
	}
	const options = readInitHostOptions(first, true);
	const { props } = first as { props?: unknown };
	assertHostProps(props);
	return { ...options, props };
}

/** Checks the options object's own keys, and every value but `props`. */
function readInitHostOptions(
	value: unknown,
	acceptsProps: boolean,
): Pick<HostStartOptions, "consumerOrigins" | "autoInit" | "autoResize"> {
	if (!isNonArrayObject(value)) {
		throw callShapeError(
			"initHost() requires an options object with consumerOrigins.",
		);
	}
	// Removed names come first, so a renamed option is reported by its new name.
	for (const [name, message] of Object.entries(REMOVED_INIT_HOST_OPTIONS))
		if (hasOwnDeclaredField(value, name)) throw callShapeError(message);
	const { consumerOrigins, autoInit, autoResize, props } = value as Record<
		string,
		unknown
	>;
	if (props !== undefined && !acceptsProps)
		throw callShapeError(
			"initHost(Component, options) does not take props; the component supplies its own prop definitions.",
		);
	assertKnownOptions(
		"initHost()",
		value,
		acceptsProps ? [...INIT_HOST_OPTIONS, "props"] : INIT_HOST_OPTIONS,
		` Use ${INIT_HOST_CALL_SHAPE}.`,
	);
	if (consumerOrigins === undefined) {
		throw callShapeError(
			"initHost() requires consumerOrigins, the consumer origins allowed to embed this host; pass '*' to allow any origin. See https://github.com/jshsmth/forgeframe#origin-security.",
		);
	}
	try {
		assertOriginMatcher(
			consumerOrigins,
			"initHost() consumerOrigins",
			"allowed",
		);
	} catch (error) {
		throw callShapeError(`${normalizeError(error).message}.`);
	}
	if (autoInit !== undefined && typeof autoInit !== "boolean") {
		throw callShapeError("initHost() autoInit must be a boolean.");
	}
	return {
		consumerOrigins: consumerOrigins as OriginMatcher,
		autoInit: autoInit ?? true,
		autoResize: readAutoResize(autoResize),
	};
}

/**
 * Checks the `props` of the tag-agnostic form, which must say what it accepts:
 * definitions, or `"unchecked"` for every field.
 */
function assertHostProps(
	props: unknown,
): asserts props is HostStartOptions["props"] {
	if (props === undefined)
		throw new ForgeFrameError(
			"VALIDATION",
			"initHost() needs props. Pass your prop definitions, or props: 'unchecked' to accept every field without validation.",
		);
	if (props === "unchecked") return;
	if (!isNonArrayObject(props))
		throw callShapeError(
			"initHost() props must be a prop definitions object or 'unchecked'.",
		);
	assertPropDefinitionsObject(props);
}

/** Checks `autoResize` and gives `true` its meaning, which is the height. */
function readAutoResize(value: unknown): AutoResizeOptions | undefined {
	if (value === undefined || value === false) return undefined;
	if (value === true) return { height: true };
	if (!isNonArrayObject(value))
		throw callShapeError(
			"initHost() autoResize must be a boolean or an object.",
		);
	assertKnownOptions(
		"initHost() autoResize",
		value,
		["height", "width", "element"],
		` Use ${INIT_HOST_CALL_SHAPE}.`,
	);
	const { height, width, element } = value as AutoResizeOptions;
	for (const [side, follows] of Object.entries({ height, width }))
		if (follows !== undefined && typeof follows !== "boolean")
			throw callShapeError(`initHost() autoResize ${side} must be a boolean.`);
	if (!height && !width)
		throw callShapeError(
			"initHost() autoResize needs height: true, width: true or both.",
		);
	if (element !== undefined) assertSelector(element);
	return { height, width, element };
}

function assertSelector(element: unknown): void {
	if (typeof element !== "string")
		throw callShapeError(
			"initHost() autoResize element must be a CSS selector.",
		);
	// A server cannot check the selector, and has nothing to follow.
	if (typeof document === "undefined") return;
	try {
		document.querySelector(element);
	} catch {
		throw callShapeError(
			`initHost() autoResize element must be a CSS selector, but the browser rejects "${element}".`,
		);
	}
}
