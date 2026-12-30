/** Typed lifecycle subscriptions through the public instance event API. */
import {
	type ComponentEvents,
	type ComponentInstance,
	type ContextType,
	create,
	type Dimensions,
	type EventSubscriber,
	type EventType,
	type HostEvents,
	prop,
	type RemoteValue,
} from "@/index";
import type { IsEqual } from "./assert";

type Props = { amount: number };
// A synchronous method and a Date show whether the payload is the remote
// view (RemoteValue) or the raw exports.
type Exports = {
	submit: () => Promise<string>;
	count: () => number;
	updatedAt: Date;
};

declare const instance: ComponentInstance<Props, Props, Exports>;

export const eventNames: IsEqual<
	EventType,
	| "render"
	| "prerender"
	| "prerendered"
	| "rendered"
	| "close"
	| "closed"
	| "focus"
	| "resize"
	| "props"
	| "exports"
	| "error"
	| "cached"
	| "restored"
> = true;

export const contextNames: IsEqual<ContextType, "iframe" | "popup"> = true;
export const instanceEvent: IsEqual<
	typeof instance.event,
	EventSubscriber<ComponentEvents<Props, Exports>>
> = true;

/** The payload a handler for event `E` receives. */
type PayloadOf<E extends EventType> = ComponentEvents<Props, Exports>[E];
export const errorPayload: IsEqual<PayloadOf<"error">, Error> = true;
export const loadingPayloads: IsEqual<
	PayloadOf<"prerender" | "prerendered">,
	undefined
> = true;
export const cachedPayload: IsEqual<PayloadOf<"cached">, undefined> = true;
export const restoredPayload: IsEqual<
	PayloadOf<"restored">,
	{ cachedMs: number }
> = true;
export const hostEvents: IsEqual<
	keyof HostEvents,
	"error" | "cached" | "restored"
> = true;
export const propsPayload: IsEqual<PayloadOf<"props">, Props> = true;
export const exportsPayload: IsEqual<
	PayloadOf<"exports">,
	RemoteValue<Exports>
> = true;
// The I/O methods resolve to void, and subscriptions return an unsubscribe.
export const instanceMethods: IsEqual<
	[
		ReturnType<typeof instance.updateProps<{ amount: number }>>,
		ReturnType<typeof instance.render>,
		ReturnType<typeof instance.close>,
		ReturnType<typeof instance.event.on<"resize">>,
	],
	[Promise<void>, Promise<void>, Promise<void>, () => void]
> = true;
// The local DOM methods finish synchronously and return void.
export const domMethods: IsEqual<
	Pick<typeof instance, "show" | "hide" | "focus" | "resize">,
	{
		show(): void;
		hide(): void;
		focus(): void;
		resize(dimensions: Dimensions): void;
	}
> = true;
export const resizePayload: IsEqual<PayloadOf<"resize">, Dimensions> = true;

const stopResize: () => void = instance.event.on("resize", (dimensions) => {
	const size: Dimensions = dimensions;
	void size;
});
stopResize();
const stopOnce: () => void = instance.event.once("rendered", () => {});
stopOnce();

// @ts-expect-error Removed v1 event names fail type-checking.
instance.event.on("destroy", () => {});
// @ts-expect-error Removed v1 event names fail type-checking.
instance.event.once("display", () => {});
// @ts-expect-error Handlers receive the event's payload type.
instance.event.on("resize", (dimensions: { width: string }) => {
	void dimensions;
});

// @ts-expect-error Only ForgeFrame emits lifecycle events.
instance.event.emit("closed");
// @ts-expect-error Unsubscribe functions replace off().
instance.event.off("resize");
// @ts-expect-error Unsubscribe functions replace removeAllListeners().
instance.event.removeAllListeners();

// Event payloads are typed from the component's schemas.
const Checkout = create({
	tag: "typed-events-checkout",
	url: "https://example.com/checkout",
	props: { amount: prop.number(), note: prop.string().optional() },
	exports: prop.object({
		submit: prop.function.unchecked<() => string>(),
		createdAt: prop.date(),
	}),
});
const checkout = Checkout({ amount: 1 });
checkout.event.on("props", (props) => {
	const amount: number = props.amount;
	const note: string | undefined = props.note;
	void amount;
	void note;
	// @ts-expect-error props payloads only carry declared props
	void props.missing;
});
checkout.event.on("exports", (exports) => {
	const submitted: Promise<string> = exports.submit();
	const createdAt: Date = exports.createdAt;
	void submitted;
	void createdAt;
});
