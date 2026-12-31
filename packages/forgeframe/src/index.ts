/**
 * @packageDocumentation
 * ForgeFrame - cross-domain iframes and popups with verified origins and typed props.
 *
 * @remarks
 * Renders a page from another origin in an iframe or popup, and passes it
 * validated props, including functions. No runtime dependencies.
 *
 * @example
 * ```typescript
 * import { create, prop } from 'forgeframe';
 *
 * // Define a component with schema-based props
 * const LoginComponent = create({
 *   tag: 'login-component',
 *   url: 'https://auth.example.com/login',
 *   props: {
 *     email: prop.string().email(),
 *     rememberMe: prop.boolean().default(false),
 *     onLogin: prop.function({ args: [prop.object({ id: prop.string() })] }),
 *   },
 * });
 *
 * // Render the component
 * LoginComponent({
 *   email: 'user@example.com',
 *   onLogin: (user) => console.log('Logged in:', user),
 * }).render('#container');
 * ```
 */

export type { RemoteErrorCause } from "./communication/wire-error";
export type { ContextType } from "./constants";
export { VERSION } from "./constants";
export { closeAll, create } from "./core/component";
export { initHost, isHost } from "./core/host";
export { ForgeFrameError, type ForgeFrameErrorCode } from "./errors";
// Prop schema builders; the schema classes are types, built with prop.*
export {
	type AnySchema,
	type ArraySchema,
	type BooleanSchema,
	type CheckedFunction,
	type CheckedFunctionInput,
	type DateSchema,
	type DefaultedSchemaOutput,
	type EnumSchema,
	type ErrorSchema,
	type FunctionSchema,
	type FunctionSchemaOptions,
	type InferObjectInputShape,
	type InferObjectShape,
	type LiteralSchema,
	type NumberSchema,
	type ObjectSchema,
	type PromiseSchema,
	type PropSchema,
	prop,
	type RecordSchema,
	type RegExpSchema,
	type StringSchema,
	type TupleSchema,
	type UnionSchema,
} from "./props/prop";
export type {
	AnyComponent,
	AutoResizeOptions,
	Component,
	ComponentBaseOptions,
	ComponentEvents,
	ComponentInstance,
	ComponentOptions,
	ComponentUrlOptions,
	ContainerTemplate,
	Dimensions,
	EventHandler,
	EventSubscriber,
	EventType,
	ExportsOf,
	GetPeerInstancesOptions,
	Host,
	HostEvents,
	HostOf,
	HostPropsOf,
	IframeAttributes,
	IframeStyles,
	InferHostProps,
	InferProps,
	InferPropsInput,
	InitHostOptions,
	InitHostOptionsWithProps,
	InputOf,
	OriginMatcher,
	PageRestored,
	PeerInfo,
	PopupFeatures,
	PrerenderTemplate,
	PropDefinition,
	PropDelivery,
	PropsDefinition,
	PropsOf,
	PropsPatch,
	RemoteValue,
	RenderOptions,
	StandardSchemaV1,
	StandardSchemaV1Props,
	TemplateContext,
} from "./types";
