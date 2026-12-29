/** `prop.function({ args, returns })` infers both windows' function types. */
import * as v from "valibot";
import * as z from "zod";
import {
	create,
	type ExportsOf,
	type HostPropsOf,
	type InputOf,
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
		getLabel: { schema: prop.function({ args: [], returns: z.string() }) },
		legacy: prop.function.unchecked<(id: string) => number>(),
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
// An unchecked callback can be async too, as every remote call awaits it.
export type LegacyInput = Assert<
	IsEqual<Input["legacy"], (id: string) => number | Promise<number>>
>;
export type LegacyRemote = Assert<
	IsEqual<HostProps["legacy"], (id: string) => Promise<number>>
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

// The forms 2.x accepted without args no longer compile.
// @ts-expect-error A callback must declare its arguments.
prop.function();
// @ts-expect-error A type argument does not replace schemas; use unchecked<T>().
prop.function<(id: string) => void>();
// @ts-expect-error A result schema does not leave the arguments unchecked.
prop.function({ returns: prop.string() });
// @ts-expect-error args cannot be undefined.
prop.function({ args: undefined });
// @ts-expect-error unchecked() takes a type, not schemas.
prop.function.unchecked({ args: [] });
// Without returns the callback gives no result, whatever it returns.
export type SilentInput = Assert<
	IsEqual<NonNullable<Input["onDone"]>, () => void>
>;
export type SilentResult = Assert<
	IsEqual<ReturnType<NonNullable<HostProps["onDone"]>>, Promise<void>>
>;
Payment({ ...input, onDone: () => 42 });
Payment({ ...input, onDone: async () => {} });
// @ts-expect-error Args must be schemas.
prop.function({ args: [String] });
// @ts-expect-error Only args and returns are accepted.
prop.function({ args: [], parameters: [] });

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
