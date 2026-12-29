/** Public cross-window values preserve data shapes and expose asynchronous callbacks. */
import {
	create,
	type ExportsOf,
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
