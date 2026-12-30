/**
 * Type-level assertions for the public host runtime surface.
 *
 * Pins prop and exports inference through `initHost(Component, ...)`,
 * `HostPropsOf` and `HostOf`, the `Host` handle it returns, the tag-agnostic form's
 * inferred props, how annotated and `satisfies` definitions type withheld
 * props, and the v1 start-up and read paths that no longer exist.
 */
// @ts-expect-error ForgeFrame 2 has no default export; use named imports.
import ForgeFrame, {
	type AnyComponent,
	type AutoResizeOptions,
	type Component,
	create,
	type EventSubscriber,
	type ExportsOf,
	type Host,
	type HostEvents,
	type HostOf,
	type HostPropsOf,
	type InferHostProps,
	type InitHostOptions,
	type InitHostOptionsWithProps,
	type InputOf,
	initHost,
	type PropDefinition,
	type PropsDefinition,
	type PropsOf,
	prop,
	type RemoteValue,
} from "@/index";
import type { IsEqual, Simplify } from "./assert";

void ForgeFrame;

const PaymentForm = create({
	tag: "typed-payment-form",
	url: "https://pay.example.com/form",
	props: {
		amount: prop.number(),
		onSuccess: prop.function.unchecked<(id: string) => void>(),
	},
});

type PaymentProps = { amount: number; onSuccess: (id: string) => void };

const host = initHost(PaymentForm, { consumerOrigins: "*" });
type PaymentHost = NonNullable<typeof host>;
// ready resolves to the inferred host props; the error event carries an Error.
export const readyResolvesProps: IsEqual<
	PaymentHost["ready"],
	Promise<RemoteValue<PaymentProps>>
> = true;
export const onPropsPayload: IsEqual<
	Parameters<Parameters<PaymentHost["onProps"]>[0]>[0],
	RemoteValue<PaymentProps>
> = true;
// Controls resolve to void; a widened return type would fail here.
export const hostControls: IsEqual<
	[
		ReturnType<PaymentHost["close"]>,
		ReturnType<PaymentHost["resize"]>,
		ReturnType<PaymentHost["onProps"]>,
	],
	[Promise<void>, Promise<void>, () => void]
> = true;
// init() returns nothing; failures go to on('error').
export const hostInitReturnsVoid: IsEqual<
	ReturnType<PaymentHost["init"]>,
	void
> = true;
export const hostEventSource: IsEqual<
	PaymentHost["on"],
	EventSubscriber<HostEvents>["on"]
> = true;
export const consumerWindow: IsEqual<
	ReturnType<Host["getConsumerWindow"]>,
	Window | null
> = true;
export const hostErrorPayload: IsEqual<HostEvents["error"], Error> = true;

if (host) {
	const ready: Promise<RemoteValue<PaymentProps>> = host.ready;
	// @ts-expect-error the hostProps property was removed; await host.ready.
	void host.hostProps;
	// @ts-expect-error getConsumer() was removed.
	void host.getConsumer;
	// @ts-expect-error ready is read-only.
	host.ready = ready;
	const resized: Promise<void> = host.resize({ width: 1, height: 2 });
	const uid: string = host.uid;
	const tag: string = host.tag;
	void resized;
	void uid;
	void tag;

	const stopErrors: () => void = host.on("error", (error) => {
		const cause: unknown = error.cause;
		void cause;
	});
	stopErrors();
	host.once("error", (error: Error) => {
		void error;
	});
	// @ts-expect-error Host events have only error; observe props with host.onProps().
	host.on("props", () => {});
	// @ts-expect-error Host events have only error.
	host.on("resize", () => {});
	const reported: Promise<void> = host.reportError(new Error("x"));
	void reported;
	// @ts-expect-error onError was renamed reportError.
	void host.onError;

	host.init();
	host.destroy();

	// Observer typing remains compatible with synchronous, async, and implicit-value handlers.
	host.onProps(async () => {});
	host.onProps(({ amount }) => amount);
}

// The tag-agnostic form infers props from its definitions.
const tagAgnosticHost = initHost({
	props: { label: prop.string() },
	consumerOrigins: ["https://app.example.com", /\.example\.com$/],
	autoInit: false,
});
export const tagAgnosticReady: IsEqual<
	Simplify<Awaited<NonNullable<typeof tagAgnosticHost>["ready"]>>,
	{ label: string }
> = true;
const untypedHost: Host | null = initHost({
	props: "unchecked",
	consumerOrigins: "*",
});
void untypedHost;
// @ts-expect-error a tag-agnostic host must say that its props are unchecked.
initHost({ consumerOrigins: "*" });
// @ts-expect-error "unchecked" is the only string props accepts.
initHost({ props: "any", consumerOrigins: "*" });
// An unchecked host's props are untyped and exports accept any value.
void untypedHost?.export({ anything: true });

// HostPropsOf and initHost(Component) share one contract with the consumer.
const ExportingForm = create({
	tag: "typed-exporting-form",
	url: "https://pay.example.com/exporting",
	props: { amount: prop.number() },
	exports: prop.object({
		submit: prop.function.unchecked<() => string>(),
		valid: prop.boolean(),
	}),
});
const exportingHost = initHost(ExportingForm, { consumerOrigins: "*" });
if (exportingHost) {
	const typedProps: HostPropsOf<typeof ExportingForm> =
		await exportingHost.ready;
	void typedProps;
	const typedHost: HostOf<typeof ExportingForm> = exportingHost;
	void typedHost;
	void exportingHost.export({ submit: () => "ok", valid: true });
	// @ts-expect-error export() takes the exports schema's type
	void exportingHost.export({ submit: () => "ok", valid: "yes" });
	// @ts-expect-error export() requires every exported field
	void exportingHost.export({ valid: true });
	// A typed host still fits helpers that take untyped exports.
	const loose: Host<{ amount: number }> = exportingHost;
	void loose;
}

const options: InitHostOptionsWithProps<{ label: string }> = {
	consumerOrigins: "https://app.example.com",
	props: { label: prop.string() },
};
void initHost(options);
const componentOptions: InitHostOptions = { consumerOrigins: "*" };
void initHost(PaymentForm, componentOptions);
// @ts-expect-error the component form supplies its own prop definitions.
void initHost(PaymentForm, options);
// @ts-expect-error the form without a component needs props.
void initHost(componentOptions);

// @ts-expect-error a bare initHost() has no consumer allowlist.
initHost();
// @ts-expect-error consumerOrigins takes origin strings or patterns.
initHost(PaymentForm, { consumerOrigins: 1 });
// @ts-expect-error autoInit is a boolean.
initHost(PaymentForm, { consumerOrigins: "*", autoInit: "no" });
// @ts-expect-error the v1 positional call shape was removed.
initHost({ amount: prop.number() }, ["https://shop.example.com"]);
// @ts-expect-error the component supplies its own prop definitions.
initHost(PaymentForm, { consumerOrigins: "*", props: {} });
// @ts-expect-error deferInit was replaced by autoInit: false.
initHost(PaymentForm, { consumerOrigins: "*", deferInit: true });

// @ts-expect-error factories no longer expose host props.
void PaymentForm.hostProps;
// @ts-expect-error use the global isHost() instead.
void PaymentForm.isHost;
// @ts-expect-error use the global isHost() instead.
void PaymentForm.isEmbedded;
// @ts-expect-error canRenderTo was removed.
void PaymentForm.canRenderTo;

create({
	tag: "typed-removed-allowlist",
	url: "https://pay.example.com/form",
	// @ts-expect-error the allowlist moved to initHost(Component, { consumerOrigins }).
	allowedConsumerDomains: ["https://shop.example.com"],
});

initHost({
	consumerOrigins: "*",
	props: {
		// @ts-expect-error a prop named then is reserved.
		// biome-ignore lint/suspicious/noThenProperty: checks the reserved name
		then: prop.string(),
	},
});

// The host type matches what the host receives: sendToHost: false props are
// left out, and deliverTo props are optional; the consumer view keeps both.
const WithheldForm = create({
	tag: "typed-withheld-form",
	url: "https://pay.example.com/form",
	props: {
		amount: prop.number(),
		onClose: {
			schema: prop.function.unchecked<() => void>(),
			sendToHost: false,
		},
		secret: { schema: prop.string(), deliverTo: "same-origin" },
		token: { schema: prop.string(), deliverTo: "https://pay.example.com" },
		sent: { schema: prop.string(), sendToHost: true },
	},
});
type WithheldHostProps = {
	amount: number;
	secret?: string;
	token?: string;
	sent: string;
};
const withheldHostProps: IsEqual<
	Simplify<HostPropsOf<typeof WithheldForm>>,
	WithheldHostProps
> = true;
void withheldHostProps;
const withheldConsumerProps: IsEqual<
	Simplify<PropsOf<typeof WithheldForm>>,
	Simplify<
		Omit<WithheldHostProps, "secret" | "token"> & {
			onClose: () => void;
			secret: string;
			token: string;
		}
	>
> = true;
void withheldConsumerProps;

// HostProps defaults to Props, so a component that withholds props needs
// `typeof C`, an AnyComponent constraint or the fourth type argument: the raw
// host props, before callbacks become promise-returning.
type WithheldProps = PropsOf<typeof WithheldForm>;
type WithheldInput = InputOf<typeof WithheldForm>;
type WithheldExports = ExportsOf<typeof WithheldForm>;
// @ts-expect-error the three-parameter form types the host props as Props
const threeParameterForm: Component<
	WithheldProps,
	WithheldInput,
	WithheldExports
> = WithheldForm;
void threeParameterForm;
const fourParameterForm: Component<
	WithheldProps,
	WithheldInput,
	WithheldExports,
	Omit<WithheldProps, "onClose" | "secret" | "token"> & {
		secret?: string;
		token?: string;
	}
> = WithheldForm;
void fourParameterForm;
function acceptAnyComponent<C extends AnyComponent>(component: C): C {
	return component;
}
void acceptAnyComponent(WithheldForm);

const withheldHost = initHost(WithheldForm, { consumerOrigins: "*" });
const withheldHandle: HostOf<typeof WithheldForm> | null = withheldHost;
void withheldHandle;
if (withheldHost) {
	const props = await withheldHost.ready;
	// @ts-expect-error a sendToHost: false prop never reaches the host
	props.onClose();
	// @ts-expect-error a deliverTo prop may be withheld from this host
	const secretLength: number = props.secret.length;
	void secretLength;
	withheldHost.onProps((next) => {
		// @ts-expect-error onProps sees the same host props as ready
		void next.onClose;
	});
}

// The tag-agnostic form applies the same rules to its own definitions.
const agnosticWithheld = initHost({
	consumerOrigins: "*",
	props: {
		label: prop.string(),
		hidden: { schema: prop.string(), sendToHost: false },
		scoped: { schema: prop.string(), deliverTo: "same-origin" },
	},
});
if (agnosticWithheld) {
	const props = await agnosticWithheld.ready;
	const agnosticProps: IsEqual<
		typeof props,
		{ label: string; scoped?: string }
	> = true;
	void agnosticProps;
}

// The host type reads each entry's literal options. `satisfies` keeps them, so
// a withheld prop is left out; an annotation widens them to `sendToHost?:
// boolean`, so every annotated prop is typed as delivered, although a
// sendToHost: false prop is undefined on the host at runtime.
interface CheckoutProps {
	amount: number;
	onClose: () => void;
}
const checkoutEntries = {
	amount: prop.number(),
	onClose: { schema: prop.function.unchecked<() => void>(), sendToHost: false },
} satisfies PropsDefinition<CheckoutProps>;
const annotatedCheckoutEntries: PropsDefinition<CheckoutProps> =
	checkoutEntries;
const SatisfiedCheckout = create({
	tag: "typed-satisfied-checkout",
	url: "https://pay.example.com/checkout",
	props: checkoutEntries,
});
const AnnotatedCheckout = create({
	tag: "typed-annotated-checkout",
	url: "https://pay.example.com/checkout",
	props: annotatedCheckoutEntries,
});
const satisfiedCheckoutHost: IsEqual<
	HostPropsOf<typeof SatisfiedCheckout>,
	{ amount: number }
> = true;
void satisfiedCheckoutHost;
// Host callbacks return promises.
type AnnotatedCheckoutHostProps = {
	amount: number;
	onClose: () => Promise<void>;
};
const annotatedCheckoutHost: IsEqual<
	HostPropsOf<typeof AnnotatedCheckout>,
	AnnotatedCheckoutHostProps
> = true;
void annotatedCheckoutHost;

const satisfiedEntry = {
	schema: prop.string(),
	sendToHost: false,
} satisfies PropDefinition<string>;
const annotatedEntry: PropDefinition<string> = satisfiedEntry;
const EntryForms = create({
	tag: "typed-entry-forms",
	url: "https://pay.example.com/entries",
	props: { satisfied: satisfiedEntry, annotated: annotatedEntry },
});
const entryFormsHost: IsEqual<
	HostPropsOf<typeof EntryForms>,
	{ annotated: string }
> = true;
void entryFormsHost;

// The tag-agnostic form reads the same options.
const annotatedAgnostic = initHost({
	consumerOrigins: "*",
	props: annotatedCheckoutEntries,
});
if (annotatedAgnostic) {
	const props = await annotatedAgnostic.ready;
	const annotatedAgnosticProps: IsEqual<
		typeof props,
		AnnotatedCheckoutHostProps
	> = true;
	void annotatedAgnosticProps;
}

// An entry that only sometimes withholds its prop makes that prop optional,
// whether the options differ by union member or are typed as `any`.
declare const isPartner: boolean;
// biome-ignore lint/suspicious/noExplicitAny: Untyped configuration is the case under test.
declare const untypedConfig: any;
const VariableForm = create({
	tag: "typed-variable-form",
	url: "https://pay.example.com/variable",
	props: {
		sent: isPartner
			? { schema: prop.string() }
			: { schema: prop.string(), sendToHost: true as const },
		withheld: isPartner
			? { schema: prop.string() }
			: { schema: prop.string(), sendToHost: false as const },
		scoped: isPartner
			? { schema: prop.string() }
			: { schema: prop.string(), deliverTo: "same-origin" },
		untyped: { schema: prop.string(), sendToHost: untypedConfig },
	},
});
const variableHostProps: IsEqual<
	Simplify<HostPropsOf<typeof VariableForm>>,
	{
		sent: string;
		withheld?: string;
		scoped?: string;
		untyped?: string;
	}
> = true;
void variableHostProps;

// Without exactOptionalPropertyTypes, `sendToHost` can also be undefined.
type UndefinedOptionProps = InferHostProps<{
	maybeWithheld: {
		schema: ReturnType<typeof prop.string>;
		sendToHost: false | undefined;
	};
	sent: {
		schema: ReturnType<typeof prop.string>;
		sendToHost: true | undefined;
	};
}>;
const undefinedOptionProps: IsEqual<
	Simplify<UndefinedOptionProps>,
	{ maybeWithheld?: string; sent: string }
> = true;
void undefinedOptionProps;

for (const autoResize of [
	true,
	false,
	{ width: true },
	{ height: true, width: false, element: "#card" },
] satisfies AutoResizeOption[])
	initHost(PaymentForm, { consumerOrigins: "*", autoResize });
type AutoResizeOption = NonNullable<InitHostOptions["autoResize"]>;
const autoResizeOptions: AutoResizeOptions = { width: true };
void initHost({ ...options, autoResize: autoResizeOptions });
// @ts-expect-error autoResize is a boolean or an object.
initHost(PaymentForm, { consumerOrigins: "*", autoResize: "width" });
// @ts-expect-error element is a selector.
const elementOptions: AutoResizeOptions = { element: document.body };
void elementOptions;
