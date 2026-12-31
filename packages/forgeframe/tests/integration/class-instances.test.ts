/**
 * Integration tests for class instances. One whose data JSON cannot see would
 * arrive as `{}`, so it rejects wherever a value can cross to the other window.
 */
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { create, prop } from "@/index";
import { forgeFrameError } from "../forgeframe-error";
import { createIframeIntegrationHarness } from "./helpers";
import { connectPlaces, PLACES } from "./value-places";

/** Its data is private, and only a getter on its prototype shows it. */
class Money {
	#amount: number;
	constructor(amount: number) {
		this.#amount = amount;
	}
	get amount() {
		return this.#amount;
	}
}

/** Like a library's query builder, which runs when it is awaited. */
class Query {
	// biome-ignore lint/suspicious/noThenProperty: Stands for a library's own promise.
	then() {}
}

/** A value made by the code of another window. */
const foreign = (code: string): unknown => runInNewContext(`(${code})`);

/** A constructor from before classes. */
function OldStyle() {}
OldStyle.prototype = { read: () => 1 };

const REFUSED: [name: string, make: () => unknown][] = [
	["an instance with only private fields", () => new Money(5)],
	["an empty instance", () => new (class Empty {})()],
	["an instance of a subclass", () => new (class Price extends Money {})(5)],
	[
		"an instance with a hidden field",
		() => Object.defineProperty(new Money(5), "id", { value: 1 }),
	],
	[
		"an instance with only a symbol field",
		() => Object.assign(new Money(5), { [Symbol("id")]: 1 }),
	],
	[
		"an instance of a function with its own prototype",
		() => {
			return Reflect.construct(OldStyle, []);
		},
	],
	[
		"a private instance from another window",
		() => foreign("new (class { #amount = 5; get amount() { return 5; } })()"),
	],
	["an empty instance from another window", () => foreign("new (class {})()")],
	[
		"a private instance that a toJSON() returns",
		() => ({ toJSON: () => new Money(5) }),
	],
];

const ADVICE =
	"a class instance without enumerable fields would arrive as {}. Send a plain object, or give its class a toJSON() method.";

/** Like the result of some cookie and query parsers: no class, and no prototype to speak of. */
function Dictionary() {}
Dictionary.prototype = Object.create(null);

const ACCEPTED: [name: string, make: () => unknown, arrives: unknown][] = [
	["a plain object", () => ({ a: 1 }), { a: 1 }],
	["an empty object", () => ({}), {}],
	["an empty object from another window", () => foreign("{}"), {}],
	["an empty object without a prototype", () => Object.create(null), {}],
	[
		"one without a prototype from another window",
		() => foreign("Object.create(null)"),
		{},
	],
	["an empty dictionary", () => Reflect.construct(Dictionary, []), {}],
	["an empty array", () => [], []],
	[
		"an instance with fields",
		() => Object.assign(new Money(5), { currency: "AUD" }),
		{ currency: "AUD" },
	],
	[
		"an instance with fields from another window",
		() => foreign("new (class { currency = 'AUD'; #amount = 5; })()"),
		{ currency: "AUD" },
	],
	[
		"an instance whose only field is undefined",
		() =>
			new (class Late {
				value = undefined;
			})(),
		{},
	],
	[
		"an instance with a toJSON()",
		() =>
			new (class Hidden {
				#amount = 5;
				toJSON() {
					return { amount: this.#amount };
				}
			})(),
		{ amount: 5 },
	],
	[
		"an instance whose toJSON() returns the instance",
		() =>
			new (class Nothing {
				toJSON() {
					return this;
				}
			})(),
		{},
	],
	[
		"an instance with a toJSON() from another window",
		() =>
			foreign("new (class { #a = 5; toJSON() { return {a: this.#a}; } })()"),
		{ a: 5 },
	],
	["a Date", () => new Date(0), new Date(0)],
	["a Date from another window", () => foreign("new Date(0)"), new Date(0)],
	["a regular expression", () => foreign("/a/g"), /a/g],
	["an empty boxed string", () => Object(""), ""],
	["a boxed number from another window", () => foreign("Object(0)"), 0],
	["an empty dataset", () => document.createElement("p").dataset, {}],
	["an empty classList", () => document.createElement("p").classList, {}],
];

describe.each(PLACES)("in %s", (place) => {
	it.each(REFUSED)("rejects %s", async (_name, make) => {
		const send = (await connectPlaces())[place];
		for (const [value, path] of [
			[make(), ""],
			[{ list: [{ value: make() }] }, "list.0.value"],
		] as const) {
			const failure = (await send(value).then(
				() => expect.unreachable("the value crossed"),
				(error: unknown) => error,
			)) as Error;
			expect(failure).toEqual(forgeFrameError("VALIDATION", ADVICE));
			expect(failure.message).toMatch(
				new RegExp(`^Cannot send a value at \\S*(the root|${path}): a class`),
			);
		}
	});

	it.each(ACCEPTED)("delivers %s", async (_name, make, arrives) => {
		const send = (await connectPlaces())[place];
		for (const arrived of await send({ list: [make()] }))
			expect(arrived).toEqual({ list: [arrives] });
	});

	it("delivers errors and promises", async () => {
		const send = (await connectPlaces())[place];
		const [value] = (await send([
			foreign("new Error('no')"),
			foreign("Promise.resolve(1)"),
		])) as [[Error, Promise<number>]];
		expect(value[0]).toBeInstanceOf(Error);
		await expect(value[1]).resolves.toBe(1);
	});
});

describe("prop.object()", () => {
	const url = "https://host.example.com/widget";
	const shape = {
		amount: prop.number().optional(),
		id: prop.number().optional(),
		currency: prop.string().default("AUD"),
	};
	const definitions = {
		price: prop.object(shape).optional(),
		prices: prop.array(prop.object(shape)).optional(),
	};

	async function render() {
		const harness = createIframeIntegrationHarness();
		const instance = create({
			tag: "class-instances",
			url,
			props: definitions,
			exports: prop.object(definitions),
		})();
		const { host, hostProps } = await harness.renderHost(instance, definitions);
		return { instance, host, hostProps };
	}

	it.each(REFUSED.slice(0, -1).filter(([name]) => !name.includes("hidden")))(
		"does not turn %s into an empty object",
		async (_name, make) => {
			const { instance, host } = await render();
			const price = make() as object;
			await expect(instance.updateProps({ price })).rejects.toThrow(
				forgeFrameError("VALIDATION", "Cannot send a value at price: "),
			);
			await expect(instance.updateProps({ prices: [price] })).rejects.toThrow(
				forgeFrameError("VALIDATION", "Cannot send a value at prices.0: "),
			);
			await expect(host.export({ price } as never)).rejects.toThrow(
				forgeFrameError("VALIDATION", "Cannot send a value at price: "),
			);
		},
	);

	it.each([
		["a Blob", () => new Blob(["a"])],
		["an AbortSignal", () => new AbortController().signal],
		["a DOM node", () => document.createElement("p")],
	])("does not turn %s into an empty object", async (_name, make) => {
		const { instance } = await render();
		await expect(
			instance.updateProps({ price: make() as object }),
		).rejects.toThrow(
			forgeFrameError("VALIDATION", "Cannot send a value at price: "),
		);
	});

	it.each([
		["a File", () => new File(["a"], "a.txt")],
		["a typed array", () => new Uint8Array([1])],
		["a library's own promise", () => new Query()],
	])(
		"does not turn %s with fields of its own into its fields",
		async (_name, make) => {
			const { instance, host } = await render();
			const price = Object.assign(make(), { id: 1 }) as object;
			await expect(instance.updateProps({ price })).rejects.toThrow(
				forgeFrameError("VALIDATION", "Cannot send a value at price: "),
			);
			await expect(host.export({ price } as never)).rejects.toThrow(
				forgeFrameError("VALIDATION", "Cannot send a value at price: "),
			);
		},
	);

	it("still copies an instance whose own field is named then", async () => {
		// biome-ignore lint/suspicious/noThenProperty: The name of a field in this test.
		const price = Object.assign(new Money(5), { id: 1, then: () => "next" });
		const copy = prop.object(shape)["~standard"].validate(price);
		expect(copy).toEqual({
			// biome-ignore lint/suspicious/noThenProperty: The name of a field in this test.
			value: { id: 1, currency: "AUD", then: price.then },
		});
	});

	it("still copies an empty dataset and applies defaults", async () => {
		const { instance, hostProps } = await render();
		const price = document.createElement("p").dataset as object;
		await instance.updateProps({ price });
		expect(hostProps.price).toEqual({ currency: "AUD" });
	});

	it("still reads the fields it declares, also hidden ones", async () => {
		const { instance, hostProps } = await render();
		await instance.updateProps({
			price: Object.defineProperty(new Money(5), "id", { value: 1 }) as object,
			prices: [{}, Object.assign(new Money(5), { id: 2 })],
		});
		expect(hostProps).toMatchObject({
			price: { id: 1, currency: "AUD" },
			prices: [{ currency: "AUD" }, { id: 2, currency: "AUD" }],
		});
	});

	it("still reports a missing field first", async () => {
		const schema = prop.object({ amount: prop.number() });
		expect(schema["~standard"].validate(new Money(5))).toMatchObject({
			issues: [{ path: ["amount"] }],
		});
	});
});

it("rejects one before a frame opens, also in a URL parameter", async () => {
	createIframeIntegrationHarness();
	const container = document.createElement("div");
	document.body.append(container);
	const instance = create({
		tag: "class-instances-first",
		url: "https://host.example.com/widget",
		props: { filters: { schema: prop.any(), queryParam: true } },
	})({ filters: { price: new Money(5) } });
	await expect(instance.render(container)).rejects.toThrow(
		forgeFrameError("VALIDATION", "Cannot send a value at filters.price: "),
	);
	expect(container.querySelector("iframe")).toBeNull();
});

it.each([
	["an instance in a prop of prop.any()", prop.any(), new Money(5)],
	[
		"an instance in a prop of prop.object()",
		prop.object({ id: prop.number().optional() }),
		new Money(5),
	],
	[
		"a file with a field in a prop of prop.object()",
		prop.object({ id: prop.number().optional() }),
		Object.assign(new File(["a"], "a.txt"), { id: 1 }),
	],
])("keeps %s that is not sent", async (_name, schema, price) => {
	const harness = createIframeIntegrationHarness();
	const local = {
		price: { schema, sendToHost: false as const },
		amount: prop.number().optional(),
	};
	const amounts: unknown[] = [];
	const instance = create({
		tag: "class-instances-local",
		url: "https://host.example.com/widget",
		props: local as never,
		validate: ({ props }) => {
			amounts.push((props as { price: unknown }).price);
		},
	})({ price } as never);
	const { hostProps } = await harness.renderHost(instance, local as never);
	expect(hostProps).toEqual({});
	expect(amounts[0]).toBe(price);
});
