import type { ContextType } from "../constants";
import type { StandardSchemaV1 } from "../props/schema";
import type { ComponentEvents, EventSubscriber, HostEvents } from "./events";
import type {
	InferProps,
	PropDefinition,
	PropsDefinition,
	SelfAcceptanceError,
} from "./props";
import type { ContainerTemplate, PrerenderTemplate } from "./templates";
import type {
	AutoResizeOptions,
	Dimensions,
	IframeAttributes,
	IframeStyles,
	OriginMatcher,
	PopupFeatures,
} from "./utility";

/** Whether two types are identical, not only assignable to each other. @internal */
type IsIdentical<A, B> =
	(<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
		? true
		: false;

/**
 * What arrives unchanged. A branded primitive, such as
 * `string & { __brand: "Id" }`, also extends `object`, so test for this first.
 * @internal
 */
type Primitive = string | number | boolean | bigint | symbol | null | undefined;

// biome-ignore lint/suspicious/noExplicitAny: Matches every signature.
type AnyFunction = (...args: any[]) => unknown;

/**
 * `true` for a value whose type changes when it crosses, because a function,
 * promise, error or `toJSON()` is in it, and `never` for plain data.
 *
 * @remarks
 * A type that refers to itself cannot be compared with its own remote form: the
 * compiler gives up on the circle. This walk looks at an object's own functions
 * before it goes deeper, and answers `true` at five levels. That answer is
 * always safe: the type is then converted, which leaves plain data as it is.
 * @internal
 */
type Changes<T, Depth extends 0[] = []> = 0 extends 1 & T
	? never
	: T extends Primitive | Date | RegExp
		? never
		: T extends
					| AnyFunction
					| Promise<unknown>
					| Error
					| { toJSON(...args: never[]): unknown }
			? true
			: T extends object
				? Depth["length"] extends 5
					? true
					: T extends readonly (infer Entry)[]
						? Changes<Entry, [...Depth, 0]>
						: true extends {
									[K in keyof T]-?: Extract<T[K], AnyFunction> extends never
										? never
										: true;
								}[keyof T]
							? true
							: { [K in keyof T]-?: Changes<T[K], [...Depth, 0]> }[keyof T]
				: never;

/**
 * A function received from the other window. A call returns a promise, and each
 * value changes sides once: an argument is received by the owner, so the
 * caller passes what the owner may receive, and the result comes back to the
 * caller.
 * @internal
 */
type ReceivedFunction<T> = T extends (...args: infer Args) => infer Result
	? (
			...args: { [K in keyof Args]: SentValue<Args[K]> }
		) => Promise<RemoteValue<Awaited<Result>>>
	: never;

/**
 * A value received across the component boundary.
 *
 * @remarks
 * The same rules apply to props, exports, and the arguments and results of
 * calls. A function always returns a promise on the receiving side, even when
 * its local implementation returns synchronously, and functions inside its
 * arguments and result follow the same rule. A `Date` stays a `Date` and a
 * `RegExp` a `RegExp`. An error of any class becomes a plain `Error`, whose
 * `cause` is a {@link RemoteErrorCause}. A promise stays a promise for the
 * remote form of its value. Another value with a `toJSON()` method
 * becomes that method's result, and objects and arrays keep their shape.
 *
 * A signature that already returns a promise for a value that arrives
 * unchanged is kept as declared, with its overloads and type parameters.
 *
 * @typeParam T - The value's type in the window that supplies it.
 * @public
 */
export type RemoteValue<T> = T extends (...args: infer Args) => infer Result
	? 0 extends 1 & Result
		? (...args: Args) => Promise<Awaited<Result>>
		: [Result] extends [Promise<infer Value>]
			? [Changes<Value>] extends [never]
				? T
				: ReceivedFunction<T>
			: ReceivedFunction<T>
	: T extends Promise<infer Value>
		? Promise<RemoteValue<Value>>
		: T extends Date | RegExp
			? T
			: T extends Error
				? // Data that only looks like an error has no `cause`.
					keyof Error extends keyof T
					? Error
					: RemoteObject<T>
				: RemoteObject<T>;

/** A received value that is neither a function nor has a type of its own. @internal */
type RemoteObject<T> = T extends Primitive
	? T
	: T extends { toJSON(...args: never[]): infer Result }
		? RemoteValue<Result>
		: T extends readonly unknown[]
			? RemoteArray<T>
			: T extends object
				? { [K in keyof T]: RemoteValue<T[K]> }
				: T;

/**
 * A received array or tuple. The entries of an array are converted only when
 * they are used, so that a type such as JSON data can contain itself.
 *
 * @remarks
 * `Length` is inferred so that types with an `Exports` parameter, such as
 * `ReactInstance`, stay comparable: a check against `T` itself is invariant.
 * @internal
 */
type RemoteArray<T extends readonly unknown[]> =
	T["length"] extends infer Length
		? number extends Length
			? T extends unknown[]
				? RemoteValue<T[number]>[]
				: readonly RemoteValue<T[number]>[]
			: { [K in keyof T]: RemoteValue<T[K]> }
		: never;

/**
 * A value this window passes to the other: the counterpart of
 * {@link RemoteValue}. A function in it can return synchronously, and receives
 * its arguments as remote values.
 *
 * @remarks
 * Results are compared in a tuple, because `R | Promise<R>` must not be split.
 *
 * @typeParam T - The value's type as the receiving window declares it.
 * @internal
 */
export type SentValue<T> = T extends (...args: infer Args) => infer Result
	? [Result, Changes<Args>] extends [Promise<unknown>, never]
		? T
		: (
				...args: { [K in keyof Args]: RemoteValue<Args[K]> }
			) => SentResult<Result>
	: T extends Promise<infer Value>
		? Promise<SentValue<Value>>
		: T extends Primitive | Date | RegExp
			? T
			: T extends readonly unknown[]
				? SentArray<T>
				: T extends object
					? { [K in keyof T]: SentValue<T[K]> }
					: T;

/** The counterpart of {@link RemoteArray}. @internal */
type SentArray<T extends readonly unknown[]> = T["length"] extends infer Length
	? number extends Length
		? T extends unknown[]
			? SentValue<T[number]>[]
			: readonly SentValue<T[number]>[]
		: { [K in keyof T]: SentValue<T[K]> }
	: never;

/** A result or a promise for it; `void` already accepts both. @internal */
type SentResult<Result> =
	IsIdentical<Result, void> extends true
		? Result
		: Result | Promise<Awaited<Result>>;

/**
 * A definition map from which `create()` and `initHost()` infer props.
 *
 * @remarks
 * Entries are objects (schemas, callable schemas and wrapped definitions), so
 * a plain props type passed as a type argument fails here. Their shape is
 * checked by {@link CheckedPropsDefinition} rather than by this constraint: a
 * schema constraint would give generic builders such as `prop.any()` a
 * contextual type and widen their inferred type.
 * @internal
 */
export type InferablePropsDefinition = Record<string, object>;

/**
 * Whether a schema's output is valid input to the same schema. A callback that
 * takes a function is compared as it is sent: its input receives that function
 * as a remote one, which its output's type does not show.
 * @internal
 */
type IsSelfAccepting<Schema> =
	Schema extends StandardSchemaV1<infer Input, infer Output>
		? [Output] extends [Input]
			? true
			: [SentValue<Output>] extends [Input]
				? true
				: false
		: true;

/**
 * The transport options a wrapped entry is checked against; any other field,
 * such as a misspelled option, is reported as `never`.
 * @internal
 */
type WrappedPropOptions<Entry> = Omit<PropDefinition, "schema"> & {
	[Field in Exclude<keyof Entry, keyof PropDefinition>]: never;
};

/**
 * Prop names no component may define: `then` would make the props a
 * thenable, and `children` would receive React JSX children.
 * @internal
 */
export type ReservedPropName = "then" | "children";

/**
 * Reports, at the offending entry or its wrapped `schema` field, an entry that
 * is not schema-backed, uses a reserved name or an unknown wrapped option, or
 * whose schema does not accept its own output.
 * @internal
 */
export type CheckedPropsDefinition<D> = {
	[K in keyof D]: K extends ReservedPropName
		? "ForgeFrame: then and children are reserved prop names"
		: D[K] extends StandardSchemaV1
			? IsSelfAccepting<D[K]> extends true
				? unknown
				: SelfAcceptanceError
			: D[K] extends { schema: infer Schema extends StandardSchemaV1 }
				? IsSelfAccepting<Schema> extends true
					? WrappedPropOptions<D[K]>
					: { schema: SelfAcceptanceError }
				: D[K] extends StandardSchemaV1 | { schema: StandardSchemaV1 }
					? unknown
					: "ForgeFrame: a prop entry must be a Standard Schema or a { schema } definition";
};

/** Reports an `exports` value that is not a self-accepting Standard Schema. @internal */
type CheckedExportsSchema<S> = S extends undefined
	? unknown
	: S extends StandardSchemaV1
		? IsSelfAccepting<S> extends true
			? unknown
			: "ForgeFrame: an exports schema's output must be valid input to the same schema"
		: "ForgeFrame: exports must be a Standard Schema";

/** The exports type an optional `exports` schema describes. @internal */
export type InferExports<S> = S extends StandardSchemaV1
	? StandardSchemaV1.InferOutput<S>
	: unknown;

/** Component options whose prop and exports types are inferred from their schemas. @internal */
export type InferredComponentOptions<
	D extends InferablePropsDefinition,
	S,
> = Omit<ComponentBaseOptions<InferProps<D>>, "props" | "exports"> &
	ComponentUrlOptions<InferProps<D>> & {
		props?: D & CheckedPropsDefinition<D>;
		exports?: S & CheckedExportsSchema<S>;
	};

/**
 * The factory's arguments: the props argument is required exactly when a key
 * of the input is required.
 * @internal
 */
type ComponentFactoryArguments<Input> =
	Record<PropertyKey, never> extends Input ? [props?: Input] : [props: Input];

/**
 * Configuration options for creating a component.
 *
 * @typeParam P - The normalized props type for the component
 *
 * @remarks
 * These options are passed to `create()` to define a new component.
 *
 * @example
 * ```typescript
 * import { prop } from 'forgeframe';
 *
 * const options: ComponentOptions<MyProps> = {
 *   tag: 'my-component',
 *   url: 'https://example.com/component',
 *   props: {
 *     name: prop.string(),
 *   },
 *   dimensions: { width: 400, height: 300 },
 * };
 * ```
 *
 * @public
 */
export type ComponentOptions<P = Record<string, unknown>> =
	ComponentBaseOptions<P> & ComponentUrlOptions<P>;

/**
 * Where a component's host lives and which host origins it trusts.
 *
 * @typeParam P - The normalized props type for the component
 *
 * @remarks
 * A static `url` may omit `hostOrigins`; its own origin is then trusted. A
 * function `url` requires `hostOrigins`, so a URL computed from props or
 * configuration never makes an unlisted origin trusted.
 *
 * @public
 */
export type ComponentUrlOptions<P = Record<string, unknown>> =
	| {
			/** URL of the host component page. */
			url: string;
			/**
			 * Host origins this component trusts and may open. Defaults to the
			 * origin of `url`. An empty array is rejected.
			 */
			hostOrigins?: OriginMatcher;
	  }
	| {
			/** Function that returns the host URL from the props. */
			url: (props: P) => string;
			/**
			 * Host origins this component trusts and may open. Every URL the
			 * function returns must match; `'*'` trusts any http(s) origin. An
			 * empty array is rejected.
			 */
			hostOrigins: OriginMatcher;
	  };

/**
 * Component options other than `url` and `hostOrigins`.
 *
 * @typeParam P - The normalized props type for the component
 *
 * @public
 */
export interface ComponentBaseOptions<P = Record<string, unknown>> {
	/**
	 * Unique tag name for the component.
	 *
	 * @remarks
	 * Must start with a lowercase letter and contain only lowercase letters,
	 * numbers, and hyphens.
	 */
	tag: string;

	/**
	 * Prop definitions for validation and delivery to the host.
	 */
	props?: PropsDefinition<P>;

	/**
	 * Standard Schema for the value the host passes to `host.export()`.
	 *
	 * @remarks
	 * `create()` infers `instance.exports` and the host's `export()` parameter
	 * from it. The consumer validates every export against it before replacing
	 * `instance.exports`: invalid exports keep the previous ones, reject the
	 * host's `export()` and emit `error`. A host started with
	 * `initHost(Component, ...)` checks its exports before sending them. Like a
	 * prop schema, it must return a valid value unchanged, so transforms are
	 * rejected. Omitted, exports are `unknown` and not validated.
	 *
	 * @example
	 * ```typescript
	 * exports: prop.object({
	 *   validate: prop.function({ args: [], returns: prop.boolean() }),
	 *   ready: prop.boolean(),
	 * }),
	 * ```
	 */
	exports?: StandardSchemaV1;

	/**
	 * Default dimensions for the component.
	 */
	dimensions?: Dimensions | ((props: P) => Dimensions);

	/**
	 * Default rendering context (iframe or popup); `render(container, context)`
	 * overrides it per call.
	 * @defaultValue 'iframe'
	 */
	context?: ContextType;

	/**
	 * Opts this component in to peer discovery through `getPeerInstances()`.
	 *
	 * @remarks
	 * Omitted, this component's instances are never listed to other hosts, and
	 * its hosts cannot discover peers. `"same-origin"` lists its instances to hosts
	 * verified at the same origin as their own host. A matcher also admits
	 * requesting hosts verified at a matching origin. Hosts with an opaque
	 * (`"null"`) origin never discover peers and are never listed.
	 */
	peers?: "same-origin" | OriginMatcher;

	/**
	 * The iframe's sandbox attribute.
	 *
	 * @remarks
	 * Omitted, the iframe gets `allow-scripts allow-same-origin allow-forms
	 * allow-popups`. A string is written as given and must include
	 * `allow-scripts` and `allow-same-origin`, because the host runs script and
	 * an opaque origin is never trusted. `false` writes no sandbox attribute.
	 * Popups are never sandboxed: `window.open()` cannot apply one. The default
	 * protects only against a cross-origin host, since a same-origin host with
	 * `allow-scripts` and `allow-same-origin` can remove its own sandbox.
	 * @defaultValue `'allow-scripts allow-same-origin allow-forms allow-popups'`
	 */
	sandbox?: string | false;

	/**
	 * Custom container template function.
	 */
	containerTemplate?: ContainerTemplate<P>;

	/**
	 * Custom prerender (loading state) template function.
	 */
	prerenderTemplate?: PrerenderTemplate<P>;

	/**
	 * Custom loading content inside a popup window, shown until the host page
	 * arrives.
	 *
	 * @remarks
	 * `doc` is the popup's own document and `container` its body, so create
	 * elements with `doc`; the consumer page's stylesheets do not apply there.
	 * Omitted, the popup shows the default spinner. Return `null` for a blank
	 * popup. Loading content on the consumer page still comes from
	 * `prerenderTemplate`. Iframes ignore this option.
	 */
	popupPrerenderTemplate?: PrerenderTemplate<P>;

	/**
	 * Where a popup opens on the screen. Omitted, it is centered over the page's
	 * window, and so is a side that is left out.
	 *
	 * @remarks
	 * A function runs each time ForgeFrame opens a popup, so it can read where
	 * the page's window is at that moment. Browsers move a popup that would be off
	 * the screen. Iframes, and a popup that the page opened itself, ignore this
	 * option.
	 *
	 * @example
	 * ```typescript
	 * popupFeatures: () => ({ left: window.screenX + 40, top: window.screenY + 80 })
	 * ```
	 */
	popupFeatures?: PopupFeatures | ((props: P) => PopupFeatures);

	/**
	 * Milliseconds each fade of the iframe's reveal takes: the loading content
	 * fades out, then the iframe fades in.
	 *
	 * @remarks
	 * `render()` resolves after both. `0` reveals the iframe at once. Popups
	 * ignore it.
	 * @defaultValue 50
	 */
	fadeDuration?: number;

	/**
	 * Validates props before rendering and before each update. Throw to reject
	 * them. It must be synchronous: returning a promise is a `VALIDATION` error.
	 *
	 * @remarks
	 * It runs only on the consumer. A host never calls it, even when it starts
	 * with this component, so check rules that security depends on again there.
	 */
	validate?: (opts: { props: P }) => void;

	/**
	 * Additional HTML attributes for the iframe. Popups ignore them. Set the
	 * sandbox with the `sandbox` option; `attributes` may not include it.
	 */
	attributes?: IframeAttributes | ((props: P) => IframeAttributes);

	/**
	 * CSS styles to apply to the iframe element.
	 *
	 * @remarks
	 * The default container has the iframe's size and clips a `boxShadow`, and a
	 * `border` without `boxSizing: 'border-box'`. Put a shadow on the element you
	 * render into, or on a wrapper from `containerTemplate`.
	 *
	 * @example
	 * ```typescript
	 * style: {
	 *   border: '1px solid #ccc',
	 *   borderRadius: '8px',
	 *   boxSizing: 'border-box',
	 * }
	 * ```
	 */
	style?: IframeStyles | ((props: P) => IframeStyles);

	/**
	 * Milliseconds the initial handshake may take before `render()` rejects
	 * with `INIT_TIMEOUT`.
	 *
	 * @remarks
	 * It bounds only the handshake. Remote callbacks have no timeout. For an
	 * iframe with `loading="lazy"` it starts when the iframe comes into view or
	 * its page has loaded, whichever is first. On a page the browser
	 * prerenders it starts when the visitor opens the page, or when the host
	 * page has loaded if that is earlier.
	 *
	 * When it ends more than a second late, because the device slept, the tab was
	 * suspended or a dialog held the page, the host gets one extension: the same
	 * time again, at most 5 seconds.
	 * @defaultValue 10000
	 */
	initTimeout?: number;

	/**
	 * Content Security Policy nonce for the inline `<style>` of the default
	 * loading spinner.
	 *
	 * @remarks
	 * Custom templates read it from `TemplateContext.cspNonce`. It is never
	 * sent to the host.
	 */
	cspNonce?: string;
}

/**
 * A component's `peers` option: omitted, `'same-origin'`, or an origin matcher.
 * @internal
 */
export type PeersOption = ComponentBaseOptions["peers"];

/**
 * The keys of `Input` that the factory input requires: the same rule
 * `InferPropsInput` applies to the definitions, read from the input type.
 * @internal
 */
type RequiredInputKey<Input> = {
	[K in keyof Input]-?: undefined extends Input[K] ? never : K;
}[keyof Input];

/**
 * A patch for {@link ComponentInstance.updateProps}: any subset of the
 * declared props. `undefined` resets a prop, so it is accepted for optional
 * and defaulted props only; a required prop needs a value, as in the
 * factory input. Undeclared keys are rejected.
 *
 * @remarks
 * The check reads the patch's own type, so it catches object literals and
 * precisely typed patches. A patch typed `Partial<Input>` still compiles and
 * meets the runtime rejection instead. Generic code that forwards a patch
 * for a generic `I` types it as `PropsPatch<I, Partial<I>>`.
 *
 * @public
 */
export type PropsPatch<
	Input,
	Patch extends { [K in keyof Input]?: Input[K] | undefined },
> = Patch & {
	[K in keyof Patch]: K extends RequiredInputKey<Input>
		? Input[K]
		: K extends keyof Input
			? Patch[K]
			: `"${K & string}" is not a declared prop`;
};

/**
 * Settings of one `render()` call.
 *
 * @public
 */
export interface RenderOptions {
	/**
	 * A popup this page already opened, to render into instead of opening one.
	 *
	 * @remarks
	 * Open it in the click handler with `window.open('', '', features)`, before
	 * any asynchronous work, so that the browser does not block it. It applies
	 * to the popup context only, must still be blank, and keeps the size it was
	 * opened at.
	 *
	 * `null`, which `window.open()` returns for a blocked popup, rejects with
	 * `POPUP_BLOCKED`. A popup the user has closed rejects with `CLOSED`.
	 *
	 * The instance closes this window as it closes one it opened. A render that
	 * rejects but leaves the instance open leaves this window open too.
	 */
	window?: Window | null | undefined;
}

/**
 * Instance of a rendered component.
 *
 * @typeParam Props - The normalized props, as the consumer sees them
 * @typeParam Input - The factory input, inferred from the prop schemas: defaults
 * make keys optional and coercions accept wider types than the props
 * @typeParam Exports - The value the host exports, from the `exports` schema
 *
 * @remarks
 * Component instances are created by calling the component factory function
 * and provide methods to control the rendered component. Annotate with
 * `ComponentInstance<PropsOf<typeof C>, InputOf<typeof C>, ExportsOf<typeof C>>`,
 * or let TypeScript infer the type from the factory call.
 *
 * @example
 * ```typescript
 * const instance = MyComponent({ name: 'World' });
 * await instance.render('#container');
 * await instance.updateProps({ name: 'Updated' });
 * await instance.close();
 * ```
 *
 * @public
 */
export interface ComponentInstance<
	Props = Record<string, unknown>,
	Input = Props,
	Exports = unknown,
> {
	/**
	 * Unique instance identifier.
	 */
	readonly uid: string;

	/**
	 * Render the component into a container.
	 *
	 * @remarks
	 * Opens an iframe or popup, waits for the host's handshake and resolves
	 * once the host is ready. The `render` event fires before anything opens
	 * and `rendered` once the render has succeeded, so a `rendered` listener
	 * can close the instance without failing the render. Calling again while
	 * a render is in progress joins it when the arguments match, and rejects
	 * with `VALIDATION` when they differ.
	 *
	 * A failure before the `render` event, such as invalid props or options, a
	 * rejected URL or a missing container, leaves the instance open, and so does
	 * `POPUP_BLOCKED`: it can render again, for example in an iframe. Any later
	 * failure closes it: `closed` fires and updates held behind the render reject
	 * with `CLOSED`, whose `cause` is the render's failure, before this promise
	 * rejects.
	 *
	 * @param container - CSS selector or element to render into
	 * @param context - Override the default context (iframe/popup)
	 * @param options - Settings of this render, such as a popup the page
	 * already opened
	 * @returns Promise that resolves when rendering is complete
	 * @throws ForgeFrameError `CLOSED` after the instance is closed or for a
	 * supplied popup the user closed, `VALIDATION` once rendered, for props the
	 * component does not accept, an unknown option, different arguments while
	 * rendering or a supplied window it cannot use,
	 * `POPUP_BLOCKED`, `INIT_TIMEOUT`, `CANCELLED` when `close()` interrupts it,
	 * or the host's failure
	 */
	render(
		container: string | HTMLElement,
		context?: ContextType,
		options?: RenderOptions,
	): Promise<void>;

	/**
	 * Close and destroy the component.
	 *
	 * @returns Promise that resolves when closed
	 */
	close(): Promise<void>;

	/**
	 * Focus the component window. It changes only this page, so the focus
	 * and the `focus` event happen before it returns.
	 */
	focus(): void;

	/**
	 * Resize the component to new dimensions, before it returns.
	 *
	 * @remarks
	 * With nothing mounted it does nothing and emits no `resize`.
	 *
	 * @param dimensions - New dimensions
	 * @throws ForgeFrameError `VALIDATION` for a cross-origin popup, which the
	 * browser does not let the consumer resize; call `host.resize()` from
	 * the host instead
	 */
	resize(dimensions: Dimensions): void;

	/** Show the component (if hidden), before it returns. */
	show(): void;

	/** Hide the component, before it returns. */
	hide(): void;

	/**
	 * Update the component's props.
	 *
	 * @remarks
	 * Props are normalized and validated before being sent to the host. A key
	 * left out keeps its value; a key set to `undefined` resets the prop to
	 * its default, so required props reject `undefined` here as they do in
	 * the factory input.
	 *
	 * After the host is destroyed, an update is saved without being sent. A
	 * host that initializes again in that window starts with the latest props.
	 *
	 * @param props - Partial props to merge with existing
	 * @returns Promise that resolves once the props are saved and, when a live
	 * host is connected, acknowledged
	 */
	updateProps<
		const Patch extends { [K in keyof Input]?: Input[K] | undefined },
	>(props: PropsPatch<Input, Patch>): Promise<void>;

	/**
	 * Subscribes to lifecycle events with `on` and `once`.
	 *
	 * @remarks
	 * Both return an unsubscribe function. Only ForgeFrame emits these events.
	 */
	readonly event: EventSubscriber<ComponentEvents<Props, Exports>>;

	/**
	 * Data exported from the host component via `host.export()`, once
	 * it has passed the component's `exports` schema.
	 */
	readonly exports?: RemoteValue<Exports> | undefined;
}

/**
 * Component factory function and static properties.
 *
 * @typeParam Props - The normalized props, as the consumer holds them
 * @typeParam Input - The factory input, inferred from the prop schemas: defaults
 * make keys optional and coercions accept wider types than the props. The
 * props argument is required exactly when a key of `Input` is required.
 * @typeParam Exports - The value the host exports, from the `exports` schema
 * @typeParam HostProps - The normalized props the host receives: `Props`
 * without `sendToHost: false` props, with `deliverTo` props optional. It
 * defaults to `Props`, so a three-parameter annotation or a `Component<P>`
 * parameter rejects a component that withholds props; use `typeof C`, or
 * constrain generics with {@link AnyComponent}.
 *
 * @remarks
 * This is the return type of `create()`. Call it to create consumer
 * instances. A host page passes it to `initHost()`, which validates incoming
 * props with the same definitions.
 *
 * @example
 * ```typescript
 * import { create, initHost } from 'forgeframe';
 *
 * const MyComponent = create({ ... });
 *
 * // In the consumer: create an instance
 * const instance = MyComponent({ name: 'World' });
 *
 * // In the host page: start the host runtime and read its props
 * const host = initHost(MyComponent, { consumerOrigins: 'https://app.example.com' });
 * const props = await host?.ready;
 * ```
 *
 * @public
 */
export interface Component<
	Props = Record<string, unknown>,
	Input = Props,
	Exports = unknown,
	HostProps = Props,
> {
	/**
	 * Create a new component instance with props.
	 *
	 * @param props - Props to pass to the component
	 * @returns New component instance
	 */
	(
		...args: ComponentFactoryArguments<Input>
	): ComponentInstance<Props, Input, Exports>;

	/**
	 * Live instances of this component, in creation order.
	 *
	 * @remarks
	 * Each read returns a new frozen snapshot. A held snapshot does not update,
	 * so read it again after closing instances.
	 */
	readonly instances: readonly ComponentInstance<Props, Input, Exports>[];

	/**
	 * The props this component's host receives. Type-only: never set at
	 * runtime; read it with {@link HostPropsOf}.
	 * @internal
	 */
	readonly [hostPropsType]?: HostProps;
}

/** Keys the type-only host props of a {@link Component}. @internal */
declare const hostPropsType: unique symbol;

/**
 * Any component returned by `create()`, whatever its props, input and exports.
 *
 * @remarks
 * Use it to constrain a generic that accepts any component, as
 * {@link PropsOf} and `createReactComponent` do.
 *
 * @public
 */
// biome-ignore lint/suspicious/noExplicitAny: Matches every component; the factory input is contravariant.
export type AnyComponent = Component<any, any, any, any>;

/**
 * The normalized props of a component, as its consumer sees them. For the
 * props its host receives, use {@link HostPropsOf}.
 *
 * @example
 * ```typescript
 * type LoginProps = PropsOf<typeof LoginForm>;
 * ```
 *
 * @public
 */
export type PropsOf<C extends AnyComponent> =
	C extends Component<infer Props, infer _Input, infer _Exports, infer _Host>
		? Props
		: never;

/**
 * What a component's factory and `updateProps()` accept.
 *
 * @public
 */
export type InputOf<C extends AnyComponent> =
	C extends Component<infer _Props, infer Input, infer _Exports, infer _Host>
		? Input
		: never;

/**
 * The output of a component's `exports` schema, or `unknown` without one.
 *
 * @public
 */
export type ExportsOf<C extends AnyComponent> =
	C extends Component<infer _Props, infer _Input, infer Exports, infer _Host>
		? Exports
		: never;

/**
 * The props a component's host receives from `await host.ready`.
 *
 * @remarks
 * Props declared `sendToHost: false` are left out, and props with a
 * `deliverTo` option are optional; {@link PropsOf} is the consumer's view.
 *
 * @example
 * ```typescript
 * function describe(props: HostPropsOf<typeof PaymentForm>) {
 *   return `${props.amount} ${props.currency}`;
 * }
 * ```
 *
 * @public
 */
export type HostPropsOf<C extends AnyComponent> = RemoteValue<
	RawHostPropsOf<C>
>;

/** A component's host props before {@link RemoteValue} applies. @internal */
type RawHostPropsOf<C extends AnyComponent> =
	C extends Component<
		infer _Props,
		infer _Input,
		infer _Exports,
		infer HostProps
	>
		? HostProps
		: never;

/**
 * The host handle `initHost(Component, ...)` returns for a component.
 *
 * @example
 * ```typescript
 * async function finish(host: HostOf<typeof PaymentForm>) {
 *   await host.export({ status: 'done' });
 *   await host.close();
 * }
 * ```
 *
 * @public
 */
export type HostOf<C extends AnyComponent> = Host<
	RawHostPropsOf<C>,
	ExportsOf<C>
>;

/**
 * A peer component instance that `getPeerInstances()` lists.
 *
 * @public
 */
export interface PeerInfo {
	/** Unique instance ID */
	uid: string;
	/** Component tag name */
	tag: string;
	/** Exported data and promise-returning methods from the peer, if any. */
	exports?: unknown;
}

/**
 * Options for getting peer component instances.
 *
 * @public
 */
export interface GetPeerInstancesOptions {
	/**
	 * If true, include peers from every component tag on the consumer page,
	 * not only this host's tag. Only components that set `peers` are listed,
	 * and a peer hosted at another origin is listed only when its `peers`
	 * matcher admits the requester's verified origin.
	 * @defaultValue false
	 */
	allTags?: boolean;
}

/**
 * Options for `initHost(Component, options)`. The form without a component
 * takes {@link InitHostOptionsWithProps}.
 *
 * @public
 */
export interface InitHostOptions {
	/**
	 * Consumer origins allowed to embed this host.
	 *
	 * @remarks
	 * Required. The host checks the consumer origin it selects for messaging
	 * before it requests any props. An empty array admits no consumer, and
	 * `'*'` admits any consumer.
	 */
	consumerOrigins: OriginMatcher;

	/**
	 * Sends INIT as soon as `ready` resolves.
	 *
	 * @remarks
	 * Set it to `false` to run host controls, such as `hide()` or `resize()`,
	 * before the consumer's `render()` resolves, then call `host.init()`.
	 *
	 * @defaultValue true
	 */
	autoInit?: boolean;

	/**
	 * Keeps the consumer's iframe at the size of this page's content.
	 *
	 * @remarks
	 * `true` follows the height only. An object chooses the height, the width or
	 * both, and can follow one element instead of the whole page.
	 *
	 * Starts once `ready` resolves, and resizes the iframe whenever the content
	 * changes. Nothing on the page may take a followed size from the viewport,
	 * for example with `100vh`: the content would follow the iframe, and
	 * `autoResize` stops with a console warning when the size does not settle.
	 * Popups ignore it.
	 *
	 * @defaultValue false
	 */
	autoResize?: boolean | AutoResizeOptions;

	/** The component supplies the prop definitions, so this form takes none. */
	props?: undefined;
}

/**
 * Options for the tag-agnostic `initHost({ props, consumerOrigins })`.
 *
 * @typeParam P - The host props type
 *
 * @public
 */
export interface InitHostOptionsWithProps<P = Record<string, unknown>>
	extends Omit<InitHostOptions, "props"> {
	/**
	 * Prop definitions that validate the consumer's props. Pass `"unchecked"`
	 * to accept every field without validation.
	 */
	props: PropsDefinition<P> | "unchecked";
}

/**
 * A started host runtime, returned by `initHost()`.
 *
 * @typeParam P - The host props type, inferred from the component passed to
 * `initHost()`
 * @typeParam Exports - The value `export()` accepts, inferred from the
 * component's `exports` schema; any value when `unknown`
 *
 * @remarks
 * The handle carries every host control; `ready` resolves to the consumer's
 * props only, so no prop name clashes with a control.
 *
 * @example
 * ```typescript
 * import { initHost } from 'forgeframe';
 * import { PaymentForm } from './payment-form';
 *
 * const host = initHost(PaymentForm, { consumerOrigins: ['https://shop.example.com'] });
 * if (host) {
 *   const props = await host.ready;
 *   await host.resize({ width: 400, height: 300 });
 *   await props.onSuccess({ amount: props.amount });
 * }
 * ```
 *
 * @public
 */
export interface Host<P = Record<string, unknown>, Exports = unknown> {
	/**
	 * Resolves to the consumer's props once its verified bootstrap has passed
	 * the host schemas.
	 *
	 * @remarks
	 * The object's identity never changes; later prop updates are applied to
	 * it, and {@link Host.onProps} reports each one. Rejects when the
	 * bootstrap response is invalid, the consumer origin is not allowed,
	 * schema validation fails, messaging fails, or the host is destroyed
	 * first. A rejected start releases the host, so `initHost()` can be called
	 * again.
	 *
	 * Each top-level callback prop is one function for the whole host session.
	 * It always calls the consumer's latest callback, and rejects with `CLOSED`
	 * while the consumer provides none. A callback nested in an object or array
	 * stops working once an update replaces it, so read it at each call.
	 */
	readonly ready: Promise<RemoteValue<P>>;

	/** Unique instance ID. */
	readonly uid: string;

	/** Component tag name. */
	readonly tag: string;

	/**
	 * The consumer window's origin, matched against `consumerOrigins` before
	 * any props are requested.
	 *
	 * @remarks
	 * The bootstrap exchange verifies it: read it as verified once `ready`
	 * resolves.
	 */
	readonly consumerOrigin: string;

	/**
	 * The window of the page that embeds this host: the iframe's parent, or the
	 * popup's opener.
	 *
	 * @remarks
	 * `null` until `ready` resolves, which is when the bootstrap exchange has
	 * verified the window, and after `destroy()`. After a reload or a move, the
	 * new page's own host returns it again.
	 *
	 * Messages sent through it skip every ForgeFrame check, and the page has to
	 * check them itself. Send them to `consumerOrigin`, never to `"*"`: the
	 * window can meanwhile show another site.
	 *
	 * @example
	 * ```typescript
	 * host.getConsumerWindow()?.postMessage(message, host.consumerOrigin);
	 * ```
	 */
	getConsumerWindow(): Window | null;

	/**
	 * Closes the component.
	 *
	 * @returns Promise that resolves when closed
	 */
	close(): Promise<void>;

	/**
	 * Focuses the component window.
	 *
	 * @remarks
	 * Resolves once this window has focus and is displayed, or after a short
	 * wait, so the host can then focus one of its own elements.
	 */
	focus(): Promise<void>;

	/**
	 * Resizes the component.
	 *
	 * @param dimensions - New dimensions
	 */
	resize(dimensions: Dimensions): Promise<void>;

	/** Shows the component, if hidden. */
	show(): Promise<void>;

	/** Hides the component. */
	hide(): Promise<void>;

	/**
	 * Exports data and methods to the consumer.
	 *
	 * @remarks
	 * The consumer validates the value against the component's `exports`
	 * schema and rejects an invalid one, keeping its previous exports. A host
	 * started with `initHost(Component, ...)` checks it before sending.
	 *
	 * @param exports - Data to export
	 * @returns Promise that resolves when the consumer has accepted the export
	 */
	export(exports: Exports): Promise<void>;

	/**
	 * Subscribes to prop updates from the consumer.
	 *
	 * @remarks
	 * Handlers receive the same props shape as `ready`. They run after the
	 * update is committed, in registration order. Async work is not awaited;
	 * synchronous throws and returned promise rejections are logged.
	 *
	 * @param handler - Function called with the new props
	 * @returns A function that removes this registration
	 */
	onProps(handler: (props: RemoteValue<P>) => void): () => void;

	/**
	 * Reports an error to the consumer, which emits it on its `error` event as
	 * a plain `Error` with the same message. Its `cause` is a
	 * {@link RemoteErrorCause} with the name and code; nothing else is sent.
	 *
	 * @returns Promise that resolves when the consumer acknowledges the error
	 */
	reportError(error: Error): Promise<void>;

	/**
	 * Lists peer component instances (other ForgeFrame components on the same
	 * consumer page).
	 *
	 * @remarks
	 * Discovery is opt-in: this host's component and every listed peer's
	 * component set `peers`. Without it on this host's component, the call
	 * rejects. Only peers whose hosts the consumer verified at this host's
	 * origin are returned, unless a peer's `peers` matcher admits this origin.
	 * Peers whose hosts are still loading are listed without exports until
	 * rediscovery. Exported methods are relayed through the consumer and
	 * return promises. Rediscover peers after a peer replaces its exports or
	 * reconnects; retired methods reject. Unrelated prop updates do not retire
	 * cached peer methods.
	 *
	 * @param options - Options for peer discovery
	 */
	getPeerInstances(options?: GetPeerInstancesOptions): Promise<PeerInfo[]>;

	/**
	 * Sends INIT to the consumer, which resolves its `render()`.
	 *
	 * @remarks
	 * Needed only with `autoInit: false`. Called before `ready` resolves, it
	 * sends INIT at that moment. It is idempotent, does nothing after
	 * `destroy()`, and sends nothing if `ready` rejects. Delivery failures are
	 * reported on the `error` event.
	 */
	init(): void;

	/**
	 * Tears down this host and tells the consumer the session ended.
	 *
	 * @remarks
	 * Idempotent. Controls reject afterwards, and `initHost()` can start a
	 * fresh host. Destroying a stale host never affects a newer one.
	 */
	destroy(): void;

	/**
	 * Subscribes to host events with `on` and `once`, which return an
	 * unsubscribe function.
	 *
	 * @remarks
	 * The `error` event always carries an `Error`. Rejected props, including a
	 * rejected bootstrap snapshot, report the validation error. Any other
	 * failed start, and an INIT delivery failure, report an `Error` whose
	 * `cause` is the original failure. Observe prop updates with
	 * {@link Host.onProps}.
	 */
	readonly on: EventSubscriber<HostEvents>["on"];

	/** Like {@link Host.on}, for the next emission only. */
	readonly once: EventSubscriber<HostEvents>["once"];
}
