/** Types that refer to themselves stay usable in props, callbacks and exports. */
import { z } from "zod";
import {
	create,
	type HostPropsOf,
	initHost,
	prop,
	type RemoteValue,
} from "@/index";
import type { IsEqual } from "./assert";

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type ReadonlyJson =
	| string
	| number
	| null
	| readonly ReadonlyJson[]
	| { readonly [key: string]: ReadonlyJson };

const JsonWidget = create({
	tag: "recursive-json",
	url: "https://example.com/widget",
	props: {
		data: prop.any<Json>(),
		onJson: prop.function({
			args: [prop.any<Json>()],
			returns: prop.any<Json>(),
		}),
		onReadonly: prop.function({ args: [prop.any<ReadonlyJson>()] }),
		onZod: prop.function({ args: [z.json()] }),
		unchecked: prop.function.unchecked<(value: Json) => Json>(),
	},
	exports: prop.object({
		read: prop.function({ args: [], returns: prop.any<Json>() }),
	}),
});
declare const props: HostPropsOf<typeof JsonWidget>;
const data: Json = props.data;
const answer: Promise<Json> = props.onJson({ list: [1, ["a", null]] });
const echoed: Promise<Json> = props.unchecked(data);
void props.onReadonly([1, { deep: ["a"] }]);
void props.onZod({ id: 1 });
// @ts-expect-error a function is not JSON.
void props.onJson(() => undefined);
void initHost(JsonWidget, { consumerOrigins: "*" })?.ready.then(
	(ready) => ready.data,
);
void [data, answer, echoed];

const arrayShapes: [
	IsEqual<RemoteValue<Json>, Json>,
	IsEqual<RemoteValue<(() => number)[]>, (() => Promise<number>)[]>,
	IsEqual<
		RemoteValue<readonly (() => number)[]>,
		readonly (() => Promise<number>)[]
	>,
	IsEqual<
		RemoteValue<[first: () => number, second?: string]>,
		[first: () => Promise<number>, second?: string]
	>,
] = [true, true, true, true];
void arrayShapes;

interface MenuItem {
	label: string;
	onClick?: (item: MenuItem) => void;
}
/** A callback that gives another object of the same type. */
interface Tree {
	name: () => string;
	load: (path: string) => Promise<Tree>;
}
const Menu = create({
	tag: "recursive-callback",
	url: "https://example.com/widget",
	props: {
		item: prop.any<MenuItem>(),
		onPick: prop.function({ args: [prop.any<MenuItem>()] }),
		unchecked: prop.function.unchecked<(item: MenuItem) => void>(),
		onMouse: prop.function.unchecked<(event: MouseEvent) => void>(),
		save: prop.function.unchecked<(item: MenuItem) => Promise<MenuItem>>(),
		tree: prop.any<Tree>(),
		loadTree: prop.function({ args: [], returns: prop.any<Tree>() }),
	},
	exports: prop.object({ tree: prop.any<Tree>() }),
});
declare const menu: HostPropsOf<typeof Menu>;
const picked: Promise<void> = menu.onPick({
	label: "a",
	onClick: (item) => void item.onClick?.({ label: "b" }),
});
const clicked: Promise<void> | undefined = menu.item.onClick?.(menu.item);
const saved: Promise<string> = menu.save({ label: "a" }).then((item) => {
	void item.onClick?.({ label: "b" }).then();
	return item.label;
});
const leaf: Promise<string> = menu.tree
	.load("a")
	.then((tree) => tree.load("b"))
	.then((tree) => tree.name());
const loaded: Promise<string> = menu.loadTree().then((tree) => tree.name());
// @ts-expect-error a received callback returns a promise.
const early: string = menu.tree.name();
void [picked, clicked, saved, leaf, loaded, early];
declare const tree: Tree;
Menu({
	item: { label: "a", onClick: (item) => void item.label },
	onPick: (item) => void item.onClick?.({ label: "b" }),
	unchecked: (item) => void item.label,
	onMouse: () => undefined,
	save: async (item) => ({ label: item.label }),
	tree,
	loadTree: () => tree,
});

// Overloads and type parameters stay when the values arrive unchanged.
interface Overloaded {
	(order: { id: string }): Promise<{ total: number }>;
	(order: number): Promise<{ total: string }>;
}
declare const overloaded: RemoteValue<Overloaded>;
const byId: Promise<{ total: number }> = overloaded({ id: "a" });
const byNumber: Promise<{ total: string }> = overloaded(1);
void [byId, byNumber];
