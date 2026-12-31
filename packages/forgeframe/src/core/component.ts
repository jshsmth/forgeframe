/**
 * @packageDocumentation
 * Component factory and registry module.
 *
 * @remarks
 * This module provides the main entry point for creating ForgeFrame components.
 * It manages a global registry of all defined components and handles component
 * creation, validation, and global teardown.
 */

import { CONTEXT } from "../constants";
import { ForgeFrameError } from "../errors";
import { isStandardSchema } from "../props/schema";
import {
	assertIframeAttributeNames,
	assertSandboxOption,
} from "../render/iframe-configuration";
import { assertPopupFeatures } from "../render/popup-layout";
import type {
	InferHostProps,
	InferProps,
	InferPropsInput,
} from "../types/props";
import type {
	Component,
	ComponentInstance,
	ComponentOptions,
	InferablePropsDefinition,
	InferExports,
	InferredComponentOptions,
} from "../types/runtime";
import { hasBrowserWindow } from "../utils/browser";
import { assertDimensions } from "../utils/dimension";
import { assertKnownOptions } from "../utils/known-options";
import { assertOriginMatcher } from "../utils/origin-pattern";
import { hasOwnDeclaredField } from "../utils/own-field";
import { isNonArrayObject } from "../utils/realm-values";
import { resolveComponentHostUrl } from "../utils/url";
import {
	clearIndexedInstances,
	getIndexedComponentInstances,
	indexComponentInstance,
	removeIndexedComponentInstance,
} from "./component-instance-index";
import {
	clearRegisteredComponents,
	hasRegisteredComponent,
	registerComponent,
} from "./component-registry";
import { ConsumerComponent } from "./consumer";
import { assertPropDefinitionsObject } from "./host/reserved-props";
import { resolveRenderContext } from "./render-context";

/**
 * Validates component configuration options.
 *
 * @param options - The component options to validate
 * @throws Error if an option is missing or invalid, or the tag is already
 * registered
 * @internal
 */
function validateComponentOptions<P>(options: ComponentOptions<P>): void {
	// Removed names come first, so a renamed option is reported by its new name.
	assertNoRemovedComponentOptions(options);
	assertKnownOptions("create()", options, Object.keys(COMPONENT_OPTIONS));
	assertComponentFields(options);
	assertComponentMatchers(options);
	resolveRenderContext(options.context, CONTEXT.IFRAME, "Component context");
	assertSandboxOption(options.sandbox);
	assertIframeAttributeNames(options.attributes);
	assertComponentProps(options.props);
	assertExportsSchema(options.exports);
	validateStaticComponentUrl(options);
	if (hasRegisteredComponent(options.tag)) {
		throw new ForgeFrameError(
			"VALIDATION",
			`Component "${options.tag}" is already registered`,
		);
	}
}

/** Checks `props`, which may be omitted. */
function assertComponentProps(props: unknown): void {
	if (props === undefined) return;
	if (!isNonArrayObject(props)) {
		throw new ForgeFrameError(
			"VALIDATION",
			"Component props must be a prop definitions object",
		);
	}
	assertPropDefinitionsObject(props);
}

/** Rejects a `create()` argument that cannot hold component options. */
function assertComponentOptionsObject(options: unknown): void {
	if (!isNonArrayObject(options)) {
		throw new ForgeFrameError(
			"VALIDATION",
			"Component options must be an object",
		);
	}
}

/**
 * Checks the shape of each scalar component option, without browser or
 * registry access. Matchers, the sandbox, attributes and prop definitions
 * have their own checks.
 */
function assertComponentFields<P>(options: ComponentOptions<P>): void {
	if (!options.tag) {
		throw new ForgeFrameError("VALIDATION", "Component tag is required");
	}

	if (
		typeof options.tag !== "string" ||
		!/^[a-z][a-z0-9-]*$/.test(options.tag)
	) {
		throw new ForgeFrameError(
			"VALIDATION",
			`Invalid component tag "${options.tag}". Must start with lowercase letter and contain only lowercase letters, numbers, and hyphens.`,
		);
	}

	if (!options.url) {
		throw new ForgeFrameError("VALIDATION", "Component url is required");
	}
	if (typeof options.url !== "string" && typeof options.url !== "function") {
		throw new ForgeFrameError(
			"VALIDATION",
			"Component url must be a string or a function",
		);
	}
	if (typeof options.url === "function" && options.hostOrigins === undefined) {
		throw new ForgeFrameError(
			"VALIDATION",
			"Component hostOrigins is required when url is a function: list the host origins the function may return, or pass '*' to trust any http(s) origin.",
		);
	}
	if (
		options.initTimeout !== undefined &&
		(typeof options.initTimeout !== "number" ||
			!Number.isFinite(options.initTimeout) ||
			options.initTimeout < 0 ||
			options.initTimeout > 2147483647)
	) {
		throw new ForgeFrameError(
			"VALIDATION",
			"Component initTimeout must be a finite number between 0 and 2147483647 milliseconds",
		);
	}

	if (
		options.fadeDuration !== undefined &&
		(typeof options.fadeDuration !== "number" ||
			!(options.fadeDuration >= 0 && options.fadeDuration <= 10000))
	) {
		throw new ForgeFrameError(
			"VALIDATION",
			"Component fadeDuration must be a number between 0 and 10000 milliseconds",
		);
	}

	if (
		options.dimensions !== undefined &&
		typeof options.dimensions !== "function"
	)
		assertDimensions("create() dimensions", options.dimensions);

	if (
		options.popupFeatures !== undefined &&
		typeof options.popupFeatures !== "function"
	)
		assertPopupFeatures(options.popupFeatures);

	if (
		options.cspNonce !== undefined &&
		(typeof options.cspNonce !== "string" || options.cspNonce === "")
	) {
		throw new ForgeFrameError(
			"VALIDATION",
			"Component cspNonce must be a non-empty string",
		);
	}
}

/** Checks the `hostOrigins` and `peers` origin matchers. */
function assertComponentMatchers<P>(options: ComponentOptions<P>): void {
	if (options.hostOrigins !== undefined)
		assertOriginMatcher(options.hostOrigins, "Component hostOrigins");
	const peers: unknown = options.peers;
	if (typeof peers === "boolean") {
		throw new ForgeFrameError(
			"VALIDATION",
			peers
				? 'Component peers: true was renamed. Use peers: "same-origin", as deliverTo spells it.'
				: 'Component peers must be "same-origin" or an origin matcher; omit it to keep peer discovery off',
		);
	}
	if (peers !== undefined && peers !== "same-origin")
		assertOriginMatcher(peers, "Component peers");
}

/**
 * Removed options a JavaScript caller may still pass. Ignoring them would
 * silently drop a safeguard or a capability, so each names its replacement.
 */
const REMOVED_COMPONENT_OPTIONS: Readonly<Record<string, string>> = {
	allowedConsumerDomains:
		'Component option "allowedConsumerDomains" was removed. Pass the allowlist to the host instead: initHost(Component, { consumerOrigins }).',
	eligible:
		'Component option "eligible" was removed. Throw from the component validate({ props }) option instead.',
	children:
		'Component option "children" was removed. Import child components in the host page and render them there; each child host calls initHost(Child, { consumerOrigins }).',
	peerDomains:
		'Component option "peerDomains" was removed. Peer discovery is opt-in: set peers: "same-origin" for same-origin peers, or peers: <origin matcher> to also admit those host origins.',
	domain:
		'Component option "domain" was renamed. Use hostOrigins, which lists host origins such as "https://pay.example.com".',
	timeout:
		'Component option "timeout" was renamed. Use initTimeout; it bounds only the initial handshake, and remote callbacks have no timeout.',
	autoResize:
		'Component option "autoResize" had no effect and was removed. To size an iframe to its content, pass autoResize to initHost().',
	defaultContext: 'Component option "defaultContext" was renamed. Use context.',
};

/** Every `create()` option; the compiler rejects a missing or extra name. */
const COMPONENT_OPTIONS: Readonly<Record<keyof ComponentOptions, true>> = {
	tag: true,
	url: true,
	hostOrigins: true,
	props: true,
	exports: true,
	dimensions: true,
	context: true,
	peers: true,
	sandbox: true,
	containerTemplate: true,
	prerenderTemplate: true,
	popupPrerenderTemplate: true,
	popupFeatures: true,
	fadeDuration: true,
	validate: true,
	attributes: true,
	style: true,
	initTimeout: true,
	cspNonce: true,
};

/** Throws a migration error for any removed component option. */
function assertNoRemovedComponentOptions(options: object): void {
	for (const [option, message] of Object.entries(REMOVED_COMPONENT_OPTIONS)) {
		if (hasOwnDeclaredField(options, option))
			throw new ForgeFrameError("VALIDATION", message);
	}
}

/** Checks that the optional `exports` option is a Standard Schema. */
function assertExportsSchema(exports: unknown): void {
	if (exports !== undefined && !isStandardSchema(exports)) {
		throw new ForgeFrameError(
			"VALIDATION",
			"Component exports must be a Standard Schema, such as prop.object({ ... }) or a Zod object",
		);
	}
}

/** Resolves static URLs using the browser's navigation base when available. */
function validateStaticComponentUrl<P>(options: ComponentOptions<P>): void {
	// Validate URL format if it's a string (can't validate function URLs at definition time)
	if (typeof options.url === "string") {
		const context = staticUrlValidationContext(
			options.url,
			hasBrowserWindow() ? document.baseURI : null,
		);

		resolveComponentHostUrl(
			options.url,
			context.baseUrl,
			context.enforceOrigins ? options.hostOrigins : undefined,
		);
	}
}

/** Relative declarations defer origin policy until a real browser origin is available. */
function staticUrlValidationContext(
	url: string,
	browserBaseUrl: string | null,
): { baseUrl: string; enforceOrigins: boolean } {
	let absolute = true;
	try {
		new URL(url);
	} catch {
		absolute = false;
	}
	return {
		baseUrl: browserBaseUrl ?? "https://forgeframe.invalid",
		enforceOrigins: browserBaseUrl !== null || absolute,
	};
}

/** Props as the runtime handles them, after inference has done its work. */
type RuntimeProps = Record<string, unknown>;

/**
 * Creates a new ForgeFrame component definition.
 *
 * @remarks
 * This is the main entry point for defining components. It creates a factory
 * function that can be called with props to create component instances.
 * Defining a component never starts a host; a host page passes the factory to
 * `initHost()`.
 *
 * Props, factory input and exports are inferred from the `props` and
 * `exports` schemas; `create()` takes no type arguments. The props argument
 * is required exactly when a prop schema rejects `undefined`. To check the
 * definitions against a hand-written interface, write
 * `props: { ... } satisfies PropsDefinition<MyProps>`, or derive the type
 * with `PropsOf<typeof MyComponent>`.
 *
 * @typeParam D - The prop definitions, inferred from `props`
 * @typeParam S - The `exports` schema, inferred from `exports`
 * @param options - Component configuration options
 * @returns A component factory function
 * @throws ForgeFrameError `VALIDATION` for a missing, invalid or unknown
 * option, or a tag that is already registered
 *
 * @example
 * ```typescript
 * import { create, prop } from 'forgeframe';
 *
 * const LoginComponent = create({
 *   tag: 'login-component',
 *   url: 'https://auth.example.com/login',
 *   props: {
 *     email: prop.string(),
 *     onLogin: prop.function({ args: [prop.object({ id: prop.string() })] }),
 *   },
 *   exports: prop.object({ reset: prop.function({ args: [] }) }),
 * });
 *
 * const instance = LoginComponent({ email: 'user@example.com', onLogin: () => {} });
 * await instance.render('#container');
 * await instance.exports?.reset();
 * ```
 *
 * @public
 */
export function create<
	const D extends InferablePropsDefinition = Record<never, never>,
	const S = undefined,
>(
	options: InferredComponentOptions<D, S>,
): Component<
	InferProps<D>,
	InferPropsInput<D>,
	InferExports<S>,
	InferHostProps<D>
>;
export function create(
	options: ComponentOptions<Record<string, unknown>>,
): Component<Record<string, unknown>> {
	// Checked before the copy, which would turn any value into an object.
	assertComponentOptionsObject(options);
	// Later changes to the caller's objects must not bypass validation.
	const runtimeOptions = copyOriginLists(options);
	validateComponentOptions(runtimeOptions);
	if (runtimeOptions.props !== undefined)
		runtimeOptions.props = copyPropDefinitions(runtimeOptions.props);

	const instances = new Set<ComponentInstance<RuntimeProps>>();
	const componentTag = runtimeOptions.tag;

	function untrackInstance(instance: ConsumerComponent<RuntimeProps>): void {
		instances.delete(instance);
		removeIndexedComponentInstance(instance.uid);
	}

	// A named regular function keeps a stable factory name and `new` behavior for JavaScript callers.
	const factory = function component(
		props?: RuntimeProps,
	): ComponentInstance<RuntimeProps> {
		// The instance calls untrackInstance itself when its teardown finishes.
		const instance = new ConsumerComponent<RuntimeProps>(
			runtimeOptions,
			props,
			untrackInstance,
		);
		instances.add(instance);
		indexComponentInstance(componentTag, instance);
		return instance;
	} as Component<RuntimeProps>;

	// A fresh frozen snapshot per read keeps callers from desynchronizing the
	// factory list from the global instance index.
	Object.defineProperty(factory, "instances", {
		get: () => Object.freeze([...instances]),
		enumerable: true,
	});

	registerComponent(factory, runtimeOptions);

	return factory;
}

/**
 * Closes every live ForgeFrame component instance.
 *
 * @remarks
 * Takes a snapshot of every live instance across all components when called,
 * closes them concurrently, and resolves once every close has finished.
 * Instances created after the call are left open. Each instance emits its
 * events and runs its callbacks exactly as a direct `close()` would.
 *
 * @returns A promise that resolves when every instance has closed
 * @throws AggregateError listing each failed close, after every close has settled
 *
 * @example
 * ```typescript
 * // Tear down every embed before leaving the page
 * await closeAll();
 * ```
 *
 * @public
 */
export async function closeAll(): Promise<void> {
	const results = await Promise.allSettled(
		getIndexedComponentInstances().map(({ instance }) => instance.close()),
	);
	const errors = results.flatMap((result) =>
		result.status === "rejected" ? [result.reason] : [],
	);
	if (errors.length > 0) {
		throw new AggregateError(
			errors,
			`${errors.length} ForgeFrame instance(s) failed to close`,
		);
	}
}

/**
 * Clears all components from the registry.
 *
 * @remarks
 * Primarily used for testing and cleanup. Does not destroy active instances.
 *
 * @internal
 */
export function clearComponents(): void {
	clearRegisteredComponents();
	clearIndexedInstances();
}

/**
 * Copies checked definitions, and each wrapped entry, so the caller cannot
 * change them after `create()` validated them. Checked entries and their
 * fields are data fields, so copying invokes no accessor.
 */
function copyPropDefinitions<D extends object>(definitions: D): D {
	const copy: Record<string, unknown> = {};
	for (const [key, entry] of Object.entries(definitions)) {
		copy[key] =
			entry === undefined || isStandardSchema(entry)
				? entry
				: { ...entry, ...copyListField(entry, "deliverTo") };
	}
	return copy as D;
}

/** Copies the options and their origin lists, so later pushes cannot widen trust. */
function copyOriginLists<O extends object>(options: O): O {
	return {
		...options,
		...copyListField(options, "hostOrigins"),
		...copyListField(options, "peers"),
	};
}

/** Copies one field when it holds an array; returns no field otherwise. */
function copyListField(source: object, field: string): Record<string, unknown> {
	const value: unknown = Reflect.get(source, field);
	return Array.isArray(value) ? { [field]: [...value] } : {};
}
