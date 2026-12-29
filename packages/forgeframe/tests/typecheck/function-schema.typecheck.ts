/** `prop.function({ args, returns })` infers both windows' function types. */
import * as v from "valibot";
import * as z from "zod";
import {
	type ArraySchema,
	create,
	type ExportsOf,
	type HostPropsOf,
	type InputOf,
	type ObjectSchema,
	type PropSchema,
	prop,
	type RemoteValue,
} from "@/index";
import type { Assert, IsEqual, Simplify } from "./assert";

const Payment = create({
	tag: "typed-function-schemas",
	url: "https://example.com/widget",
	props: {
		onPaid: prop.function({
			args: [
				prop.object({ transactionId: prop.string() }),
				z.number().default(1),
				v.optional(v.string()),
			],
			returns: prop.boolean(),
		}),
		onDone: prop.function({ args: [] }).optional(),
		getLabel: { schema: prop.function({ returns: z.string() }) },
		legacy: prop.function<(id: string) => number>(),
	},
	exports: prop.object({
		submit: prop.function({ args: [prop.string()], returns: prop.number() }),
	}),
});

type Input = InputOf<typeof Payment>;
type SimplifyFirst<T> = T extends [infer First, ...infer Rest]
	? [Simplify<First>, ...Rest]
	: never;
type HostProps = HostPropsOf<typeof Payment>;

// The consumer's callback receives schema outputs, so a default is never undefined.
export type ConsumerParameters = Assert<
	IsEqual<
		SimplifyFirst<Parameters<Input["onPaid"]>>,
		[{ transactionId: string }, number, (string | undefined)?]
	>
>;
export type ConsumerResult = Assert<
	IsEqual<ReturnType<Input["onPaid"]>, boolean | Promise<boolean>>
>;
// The host passes schema inputs, so it can leave a defaulted argument out.
export type HostParameters = Assert<
	IsEqual<
		Parameters<HostProps["onPaid"]>,
		[{ transactionId: string }, (number | undefined)?, (string | undefined)?]
	>
>;
export type HostResult = Assert<
	IsEqual<ReturnType<HostProps["onPaid"]>, Promise<boolean>>
>;
export type LabelResult = Assert<
	IsEqual<ReturnType<HostProps["getLabel"]>, Promise<string>>
>;
export type LegacyIsUnchanged = Assert<
	IsEqual<Input["legacy"], (id: string) => number>
>;

const input: Input = {
	onPaid: (payment, amount) => payment.transactionId.length > amount,
	onDone: () => undefined,
	getLabel: async () => "label",
	legacy: (id) => id.length,
};
Payment(input);
// @ts-expect-error The callback must return what the result schema accepts.
Payment({ ...input, onPaid: () => "yes" });
// @ts-expect-error The callback's parameter must accept the schema's output.
Payment({ ...input, onPaid: (payment: { transactionId: number }) => !payment });

declare const hostProps: HostProps;
void hostProps.onPaid({ transactionId: "t1" });
void hostProps.onPaid({ transactionId: "t1" }, 2, "note");
// @ts-expect-error The first argument is required.
void hostProps.onPaid();
// @ts-expect-error Argument types come from the schemas.
void hostProps.onPaid({ transactionId: 1 });
// @ts-expect-error Extra arguments are rejected.
void hostProps.onPaid({ transactionId: "t1" }, 2, "note", "extra");
// @ts-expect-error An empty args list takes no arguments.
void hostProps.onDone?.("extra");

const localExports: ExportsOf<typeof Payment> = {
	submit: async (id) => id.length,
};
declare const remoteExports: RemoteValue<ExportsOf<typeof Payment>>;
const submitted: Promise<number> = remoteExports.submit("id");
// @ts-expect-error Exported methods take their schemas' types too.
void remoteExports.submit(1);
void [localExports, submitted];

// @ts-expect-error Args must be schemas.
prop.function({ args: [String] });
// @ts-expect-error Only args and returns are accepted.
prop.function({ parameters: [] });

create({
	tag: "typed-function-schema-transform",
	url: "https://example.com/widget",
	props: {
		// @ts-expect-error An argument schema must accept its own output.
		onLength: prop.function({
			args: [z.string().transform((value) => value.length)],
		}),
	},
});

const Booking = create({
	tag: "typed-function-schema-dates",
	url: "https://example.com/widget",
	props: {
		onBook: prop.function({
			args: [
				prop.object({
					start: prop.date(),
					end: prop.date().optional(),
					cancelled: prop.date().nullable(),
					reminders: prop.array(prop.date().min(new Date(0))),
					range: prop.tuple(prop.date(), prop.string()),
					byName: prop.record(prop.object({ at: prop.date() })),
				}),
				prop.date().default(() => new Date()),
			],
			returns: prop
				.object({ confirmedAt: prop.date(), history: prop.array(prop.date()) })
				.nullable(),
		}),
		onUndeclared: prop.function({
			args: [
				prop.object({
					start: prop.date(),
					note: prop.any<{ at: Date }>(),
					union: prop.union(prop.date(), prop.string()),
				}),
				prop.any<Date>(),
				z.date(),
			],
			returns: prop.object({
				at: prop.date(),
				note: prop.any<{ at: Date }>(),
				union: prop.union(prop.date(), prop.number()),
			}),
		}),
		onUnion: prop.function({
			args: [prop.union(prop.date(), prop.array(prop.date()))],
			returns: prop.union(prop.date(), prop.number()),
		}),
		onLibrary: prop.function({ returns: z.object({ at: z.date() }) }),
		onTyped: prop.function<(at: Date) => Date>(),
	},
	exports: prop.object({
		nested: prop.object({
			move: prop
				.function({ args: [prop.date()], returns: prop.date().optional() })
				.optional(),
		}),
	}),
});

type BookingProps = HostPropsOf<typeof Booking>;
type BookArguments = Parameters<BookingProps["onBook"]>;

// A Date crosses as a Date wherever the schema declares prop.date().
export type DeclaredDateFields = Assert<
	IsEqual<
		Simplify<BookArguments[0]>,
		{
			start: Date;
			end?: Date | undefined;
			cancelled: Date | null;
			reminders: Date[];
			range: [Date, string];
			byName: Record<string, { at: Date }>;
		}
	>
>;
export type DeclaredDefaultedDate = Assert<
	IsEqual<BookArguments[1], Date | undefined>
>;
export type DeclaredDateResult = Assert<
	IsEqual<
		Awaited<ReturnType<BookingProps["onBook"]>>,
		{ confirmedAt: Date; history: Date[] } | null
	>
>;
type RemoteBookingExports = RemoteValue<ExportsOf<typeof Booking>>;
type RemoteMove = NonNullable<RemoteBookingExports["nested"]["move"]>;
export type DeclaredExportArguments = Assert<
	IsEqual<Parameters<RemoteMove>, [Date]>
>;
export type DeclaredExportResult = Assert<
	IsEqual<ReturnType<RemoteMove>, Promise<Date | undefined>>
>;

// Everywhere else a Date stays unsendable, and is received as its text.
type UndeclaredArguments = Parameters<BookingProps["onUndeclared"]>;
export type UndeclaredDateFields = Assert<
	IsEqual<
		Simplify<UndeclaredArguments[0]>,
		{ start: Date; note: { at: never }; union: string }
	>
>;
export type UndeclaredDateArgument = Assert<
	IsEqual<UndeclaredArguments[1], never>
>;
export type LibraryDateArgument = Assert<
	IsEqual<UndeclaredArguments[2], never>
>;
export type UndeclaredDateResult = Assert<
	IsEqual<
		Awaited<ReturnType<BookingProps["onUndeclared"]>>,
		{ at: Date; note: { at: string }; union: string | number }
	>
>;
export type UnionDateArgument = Assert<
	IsEqual<Parameters<BookingProps["onUnion"]>, [never[]]>
>;
export type UnionDateResult = Assert<
	IsEqual<ReturnType<BookingProps["onUnion"]>, Promise<string | number>>
>;
export type LibraryDateResult = Assert<
	IsEqual<ReturnType<BookingProps["onLibrary"]>, Promise<{ at: string }>>
>;
export type TypedCallbackIsUnchanged = Assert<
	IsEqual<BookingProps["onTyped"], (at: never) => Promise<string>>
>;

// The window that owns the function uses Dates on both sides.
Booking({
	onBook: (details, at) => ({
		confirmedAt: details.start,
		history: [at, ...details.reminders],
	}),
	onUndeclared: ({ start }) => ({ at: start, note: { at: start }, union: 1 }),
	onUnion: () => 1,
	onLibrary: () => ({ at: new Date() }),
	onTyped: (at) => at,
});

declare const booking: BookingProps;
// @ts-expect-error A declared date takes a Date, not its text.
void booking.onBook({ ...({} as BookArguments[0]), start: "2026-03-01" });

// Declaring dates keeps schemas assignable to the types people already write.
const annotated: PropSchema<Date> = prop.date();
const annotatedOptional: PropSchema<Date | undefined> = prop.date().optional();
const annotatedArray: ArraySchema<Date> = prop.array(prop.date());
const annotatedObject: ObjectSchema<{ at: Date }> = prop.object({
	at: prop.date(),
});
const annotatedRecord: PropSchema<Record<string, Date>> = prop.record(
	prop.date(),
);
const acceptDates = <T>(schema: PropSchema<T>): PropSchema<T> => schema;
void [
	annotated,
	annotatedOptional,
	annotatedArray,
	annotatedObject,
	annotatedRecord,
	acceptDates(prop.object({ at: prop.date() }).strict()),
];
// Schemas without a date keep the types they had.
export type PlainSchemaIsUnchanged = Assert<
	IsEqual<
		ReturnType<typeof plainArray.optional>,
		PropSchema<string[] | undefined, string[] | undefined>
	>
>;
const plainArray = prop.array(prop.string());
