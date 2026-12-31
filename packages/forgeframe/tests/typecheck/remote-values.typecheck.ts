/** Public cross-window values preserve data shapes and expose asynchronous callbacks. */
import {
	create,
	type ExportsOf,
	type HostPropsOf,
	prop,
	type RemoteValue,
	type StandardSchemaV1,
} from "@/index";
import type { IsEqual } from "./assert";

type Props = {
	count: () => number;
	optional?: (label: string) => Promise<string>;
	nested: { readonly callbacks: readonly [(value: number) => boolean] };
	createdAt: Date;
};

declare const hostProps: RemoteValue<Props>;
const count: Promise<number> = hostProps.count();
const optional: Promise<string> | undefined = hostProps.optional?.("label");
const nested: Promise<boolean> = hostProps.nested.callbacks[0](1);
const keepsDate: IsEqual<typeof hostProps.createdAt, Date> = true;
// @ts-expect-error Remote return values must be awaited.
const synchronousCount: number = hostProps.count();
// @ts-expect-error Remote callbacks retain their parameter types.
hostProps.nested.callbacks[0]("wrong");
// @ts-expect-error Readonly tuples stay readonly across the boundary.
hostProps.nested.callbacks[0] = () => Promise.resolve(true);

const Component = create({
	tag: "remote-value-types",
	url: "https://example.com/widget",
	props: {
		count: prop.function.unchecked<() => number>(),
		nested: prop.object({
			callbacks: prop.tuple(
				prop.function.unchecked<(value: number) => boolean>(),
			),
		}),
		createdAt: prop.date(),
	},
	exports: prop.object({
		getCount: prop.function.unchecked<() => number>(),
		createdAt: prop.date(),
		nested: prop.object({ reset: prop.function.unchecked<() => void>() }),
	}),
});
// ExportsOf is the exports schema's output; instance.exports is its remote form.
const localExports: ExportsOf<typeof Component> = {
	getCount: () => 1,
	createdAt: new Date(),
	nested: { reset: () => undefined },
};
void localExports;
const instance = Component({
	count: () => 42,
	nested: { callbacks: [(value) => value > 0] },
	createdAt: new Date(),
});
void instance.updateProps({ count: () => 7 });
const exportedCount: Promise<number> | undefined = instance.exports?.getCount();
const exportedDate: Date | undefined = instance.exports?.createdAt;
// @ts-expect-error Exported methods are asynchronous on the consumer.
const synchronousExport: number | undefined = instance.exports?.getCount();
const nestedReset: Promise<void> | undefined = instance.exports?.nested.reset();
void nestedReset;

declare const remoteVoid: RemoteValue<() => void>;
const voidResult: Promise<void> = remoteVoid();
declare const remoteArray: RemoteValue<Array<{ run: () => string }>>;
declare const remoteArrayItem: (typeof remoteArray)[number];
const arrayResult: Promise<string> = remoteArrayItem.run();

declare const remoteJsonCallback: RemoteValue<
	(data: { label: string }) => { total: number }
>;
const jsonResult: Promise<{ total: number }> = remoteJsonCallback({
	label: "example",
});

// A Date stays a Date in callback arguments and results.
declare const remoteDateResult: RemoteValue<() => { createdAt: Date }>;
const dateResult: Promise<{ createdAt: Date }> = remoteDateResult();
// @ts-expect-error Date results are not delivered as ISO strings.
const isoResult: Promise<{ createdAt: string }> = remoteDateResult();
declare const remoteDateArgument: RemoteValue<
	(data: { at: Date; label: string }) => void
>;
void remoteDateArgument({ at: new Date(), label: "example" });
// @ts-expect-error The receiving callback expects a Date, not its ISO string.
void remoteDateArgument({ at: new Date().toISOString(), label: "example" });
declare const remoteUrlResult: RemoteValue<() => { link: URL }>;
const urlResult: Promise<{ link: string }> = remoteUrlResult();
void urlResult;
declare const remoteIsoArgument: RemoteValue<
	(data: { at: string; label: string }) => void
>;
void remoteIsoArgument({ at: new Date().toISOString(), label: "example" });

// An untyped callback still answers asynchronously, so its result needs await.
type IsAny<T> = 0 extends 1 & T ? true : false;
type ReturnsAnyPromise<T extends (...args: never[]) => unknown> =
	IsAny<ReturnType<T>> extends true ? false : IsAny<Awaited<ReturnType<T>>>;
const untypedCallback = prop.function.unchecked();
type UntypedCallback = RemoteValue<
	StandardSchemaV1.InferOutput<typeof untypedCallback>
>;
const untypedReturnsPromise: ReturnsAnyPromise<UntypedCallback> = true;
type TypedArguments = RemoteValue<
	(label: string) => ReturnType<typeof JSON.parse>
>;
const typedReturnsPromise: ReturnsAnyPromise<TypedArguments> = true;
const keepsParameters: Parameters<TypedArguments> = ["label"];
void [untypedReturnsPromise, typedReturnsPromise, keepsParameters];

type Lookup = {
	(value: string): Promise<string>;
	(value: number): Promise<number>;
};
type Identity = <T extends string | number>(value: T) => Promise<T>;
declare const asyncHost: RemoteValue<{ lookup: Lookup; identity: Identity }>;
const stringLookup: Promise<string> = asyncHost.lookup("value");
const numberLookup: Promise<number> = asyncHost.lookup(42);
const identity: Promise<"value"> = asyncHost.identity("value");

// An error arrives as a plain one, whatever its class, and a RegExp stays one.
class PaymentError extends Error {
	status = 402;
}
const errorTypes: [
	IsEqual<RemoteValue<Error>, Error>,
	IsEqual<RemoteValue<PaymentError>, Error>,
	IsEqual<RemoteValue<RegExp>, RegExp>,
	IsEqual<
		RemoteValue<{ failed: PaymentError | null; pattern?: RegExp }>,
		{ failed: Error | null; pattern?: RegExp }
	>,
	// The data that v2 needed in place of an error keeps its type.
	IsEqual<
		RemoteValue<{ name: string; message: string; stack?: string; code: 1 }>,
		{ name: string; message: string; stack?: string; code: 1 }
	>,
] = [true, true, true, true, true];
const Failing = create({
	tag: "remote-error-types",
	url: "https://example.com/widget",
	props: {
		lastError: prop.error().optional(),
		pattern: prop.regexp().default(/a/),
		onFail: prop.function({ args: [prop.error()], returns: prop.regexp() }),
	},
	exports: prop.object({ failure: prop.error(), pattern: prop.regexp() }),
});
const failing = Failing({
	lastError: new PaymentError(),
	onFail: (error) => new RegExp(error.message),
});
const failure: Error | undefined = failing.exports?.failure;
const exportedPattern: RegExp | undefined = failing.exports?.pattern;
declare const failingProps: HostPropsOf<typeof Failing>;
const failed: Promise<RegExp> = failingProps.onFail(new PaymentError());
const defaultPattern: RegExp = failingProps.pattern;
// @ts-expect-error a callback that takes an error does not take its text.
failingProps.onFail("failed");
void [errorTypes, failure, exportedPattern, failed, defaultPattern];

// A promise stays one, for the remote form of its value.
const promiseTypes: [
	IsEqual<RemoteValue<Promise<number>>, Promise<number>>,
	IsEqual<
		RemoteValue<{ later?: Promise<{ at: Date; link: URL }> }>,
		{ later?: Promise<{ at: Date; link: string }> }
	>,
	IsEqual<
		RemoteValue<() => { done: Promise<PaymentError> }>,
		() => Promise<{ done: Promise<Error> }>
	>,
] = [true, true, true];
const Waiting = create({
	tag: "remote-promise-types",
	url: "https://example.com/widget",
	props: {
		quote: prop.promise(prop.object({ total: prop.number().default(0) })),
		run: prop.function({
			args: [prop.promise(prop.function({ args: [prop.string()] }))],
			returns: prop.object({ done: prop.promise(prop.date()).optional() }),
		}),
	},
	exports: prop.object({ ready: prop.promise(prop.boolean()) }),
});
const waiting = Waiting({
	quote: Promise.resolve({}),
	run: async (later) => {
		const listen: (text: string) => Promise<void> = await later;
		await listen("text");
		return { done: Promise.resolve(new Date()) };
	},
});
const ready: Promise<boolean> | undefined = waiting.exports?.ready;
declare const waitingProps: HostPropsOf<typeof Waiting>;
const quote: Promise<{ total: number }> = waitingProps.quote;
const done: Promise<{ done?: Promise<Date> | undefined }> = waitingProps.run(
	Promise.resolve((text) => void text.length),
);
// @ts-expect-error a promise prop does not take the value itself.
Waiting({ quote: { total: 1 }, run: () => ({}) });
// @ts-expect-error the promise has to give the declared value.
void waitingProps.run(Promise.resolve(1));
void [promiseTypes, ready, quote, done];

// A branded primitive is still that primitive, so it arrives unchanged.
type Id = string & { readonly __brand: "Id" };
type Cents = number & { readonly __brand: "Cents" };
type Order = {
	id: Id;
	total?: Cents;
	lines: readonly [Id, Cents];
	pay: (id: Id) => Cents;
	refund: (id: Id) => Promise<Cents>;
};
declare const idSchema: StandardSchemaV1<Id, Id>;
const Branded = create({
	tag: "branded-values",
	url: "https://example.com/widget",
	props: {
		id: idSchema,
		charge: prop.function({
			args: [prop.any<Id>()],
			returns: prop.any<Cents>(),
		}),
		order: prop.any<Order>(),
	},
});
declare const branded: HostPropsOf<typeof Branded>;
const brandedTypes: [
	IsEqual<RemoteValue<Id>, Id>,
	IsEqual<RemoteValue<Cents | null>, Cents | null>,
	IsEqual<typeof branded.id, Id>,
	IsEqual<typeof branded.order.lines, readonly [Id, Cents]>,
	IsEqual<typeof branded.order.total, Cents | undefined>,
] = [true, true, true, true, true];
const brandedResults: Promise<Cents>[] = [
	branded.charge(branded.id),
	branded.order.pay(branded.id),
	branded.order.refund(branded.order.id),
];
// @ts-expect-error a brand is kept, so a plain string is not an ID.
void branded.charge("plain");
void [brandedTypes, brandedResults];

void [
	count,
	optional,
	nested,
	keepsDate,
	synchronousCount,
	exportedCount,
	exportedDate,
	synchronousExport,
	voidResult,
	arrayResult,
	jsonResult,
	isoResult,
	dateResult,
	stringLookup,
	numberLookup,
	identity,
];
