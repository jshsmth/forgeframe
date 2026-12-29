/** Functions and Dates inside the arguments and results of calls. */
import {
	create,
	type HostPropsOf,
	type InputOf,
	prop,
	type RemoteValue,
} from "@/index";
import type { ReactInstance } from "@/react";
import type { Assert, IsEqual } from "./assert";

const Feed = create({
	tag: "typed-call-functions",
	url: "https://example.com/widget",
	props: {
		subscribe: prop.function({
			args: [
				prop.function({ args: [prop.date()], returns: prop.number() }),
				prop.object({ onEnd: prop.function({ args: [] }) }),
			],
			returns: prop.object({
				since: prop.date(),
				unsubscribe: prop.function({ args: [] }),
			}),
		}),
		loose:
			prop.function.unchecked<
				(done: (at: Date) => string) => { stop: () => number }
			>(),
	},
});
type Input = InputOf<typeof Feed>;
type HostProps = HostPropsOf<typeof Feed>;

// The page receives the host's functions, so each of them returns a promise.
type PageArguments = Parameters<Input["subscribe"]>;
export type PageListener = Assert<
	IsEqual<PageArguments[0], (at: Date) => Promise<number>>
>;
export type PageNested = Assert<
	IsEqual<PageArguments[1]["onEnd"], () => Promise<void>>
>;
export type PageLoose = Assert<
	IsEqual<Parameters<Input["loose"]>[0], (at: Date) => Promise<string>>
>;

// The host passes ordinary functions, and receives the page's as promises.
type Subscription = Awaited<ReturnType<HostProps["subscribe"]>>;
export type HostDate = Assert<IsEqual<Subscription["since"], Date>>;
export type HostUnsubscribe = Assert<
	IsEqual<Subscription["unsubscribe"], () => Promise<void>>
>;
export type HostLoose = Assert<
	IsEqual<
		Awaited<ReturnType<HostProps["loose"]>>,
		{ stop: () => Promise<number> }
	>
>;

declare const hostProps: HostProps;
void hostProps.subscribe((at) => at.getTime(), { onEnd: () => {} });
void hostProps.subscribe(async (at) => at.getTime(), { onEnd: async () => {} });
void hostProps.loose((at) => at.toISOString());
void hostProps.loose(async (at) => at.toISOString());
// @ts-expect-error The listener's result comes from its own schema.
void hostProps.subscribe(() => "late", { onEnd: () => {} });
// @ts-expect-error The listener receives a Date, not its ISO string.
void hostProps.subscribe((at: string) => at.length, { onEnd: () => {} });

Feed({
	subscribe: async (listener, { onEnd }) => {
		const answer: number = await listener(new Date());
		await onEnd();
		return { since: new Date(answer), unsubscribe: () => {} };
	},
	loose: (done) => {
		// @ts-expect-error The host's function returns a promise.
		done(new Date()).length;
		return { stop: () => 1 };
	},
});

// Deeper functions change sides again with every call.
type Deep = (outer: (inner: () => number) => string) => void;
export type RemoteDeep = Assert<
	IsEqual<
		RemoteValue<Deep>,
		(
			outer: (inner: () => Promise<number>) => string | Promise<string>,
		) => Promise<void>
	>
>;
// A promise for an object with a function is corrected, not kept as declared.
export type RemoteNested = Assert<
	IsEqual<
		RemoteValue<() => Promise<{ run: () => number }>>,
		() => Promise<{ run: () => Promise<number> }>
	>
>;
// biome-ignore lint/suspicious/noExplicitAny: The test is about any, which must stay any.
type Loose = any;
export type RemoteAny = Assert<
	IsEqual<
		RemoteValue<{ value: Loose; call: (value: Loose) => Loose }>,
		{ value: Loose; call: (value: Loose) => Promise<Loose> }
	>
>;
export type RemoteUnknown = Assert<IsEqual<RemoteValue<unknown>, unknown>>;
export type RemoteToJson = Assert<
	IsEqual<RemoteValue<{ at: Date; link: URL }>, { at: Date; link: string }>
>;
// A handle typed by hand with synchronous methods still fits.
declare const typed: ReactInstance<{ total: () => number }>;
export const checked: ReactInstance<{
	total: () => number | Promise<number>;
}> = typed;
