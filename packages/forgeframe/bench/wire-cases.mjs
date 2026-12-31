// Values for the wire codec: every kind it treats differently ("atoms"), every
// place a value can be ("places"), all pairs of atoms, and seeded random trees.
import { rng } from "./rng.mjs";

export const MARKER = "__forgeframe_wire_type__";
const PAYLOAD = "__forgeframe_wire_value__";
/** Runs code in another window, or in another context where there is no window. */
let alien;
/** Call it first, and again for a new document. */
export async function openRealm() {
	if ("process" in globalThis) {
		const module = "node:vm";
		const vm = await import(/* @vite-ignore */ module);
		const context = vm.createContext({});
		alien = (code) => vm.runInContext(code, context);
	} else {
		const frame = document.body.appendChild(document.createElement("iframe"));
		alien = (code) => frame.contentWindow.eval(code);
	}
}
/** A browser without native raw JSON sends its source as text. */
const rawJSON = (text) => JSON.rawJSON?.(text) ?? text;
/** The proxies made here, which a schema for the value must not read. */
const proxies = new WeakSet();
const remembered = (proxy) => {
	proxies.add(proxy);
	return proxy;
};
const own = (target, key, value, more = {}) =>
	Object.defineProperty(target, key, {
		value,
		enumerable: true,
		configurable: true,
		writable: true,
		...more,
	});
/** An accessor that reports each read. `read` may answer, change things or throw. */
const getter = (log, key, read, target = {}, enumerable = true) =>
	Object.defineProperty(target, key, {
		enumerable,
		configurable: true,
		get() {
			log.push(`get ${String(key)}`);
			return read(this);
		},
	});
/** A Proxy that reports every trap; `lies` replace single traps. */
export const spy = (log, target, lies = {}) =>
	remembered(
		new Proxy(
			target,
			Object.fromEntries(
				Reflect.ownKeys(Reflect)
					.filter((trap) => typeof trap === "string")
					.map((trap) => [
						trap,
						(...args) => {
							log.push(
								`${trap}(${args.length > 1 && typeof args[1] !== "object" ? String(args[1]) : ""})`,
							);
							return (lies[trap] ?? Reflect[trap])(...args);
						},
					]),
			),
		),
	);
const raise = (message, Kind = Error, extra = {}) => {
	throw Object.assign(new Kind(message), extra);
};
/** Answers each call with the next value, and the last one for ever. */
const sequence = (...values) => {
	let next = 0;
	return () => values[Math.min(next++, values.length - 1)];
};
const withHole = () => {
	const list = [1];
	list[2] = 3;
	return list;
};
const nullProto = (fields) => Object.assign(Object.create(null), fields);
const deep = (depth, leaf, asArray) => {
	let value = leaf;
	for (let i = 0; i < depth; i++) value = asArray ? [value] : { n: value };
	return value;
};

class Point {
	constructor() {
		this.x = 1;
	}
}
class Empty {}
class Secret {
	#a = 1;
	get a() {
		return this.#a;
	}
}
class List extends Array {
	map() {
		throw new Error("own map ran");
	}
	*[Symbol.iterator]() {
		yield "own iterator ran";
	}
}
class Day extends Date {}
class Failure extends TypeError {}

/** Each makes a fresh value. The first argument collects what user code ran. */
export const atoms = {
	string: () => "a",
	"empty string": () => "",
	"quoted string": () => 'say "hi" \\ / \b\f\n\r\t',
	"control characters": () => "\u0000\u001f\u007f\u0080\u2028\u2029",
	"lone high surrogate": () => "x\ud800",
	"lone low surrogate": () => "\udfffx",
	"surrogate pair": () => "\u{1f600}\ud7ff\ue000\uffff",
	"slot text": () => "forgeframe:text",
	"slot in quotes": () => '"forgeframe:text"',
	"slot after a quote": () => '"forgeframe:text',
	"proto text": () => "__proto__",
	zero: () => 0,
	"negative zero": () => -0,
	float: () => 1.5e-7,
	huge: () => 1e21,
	max: () => Number.MAX_SAFE_INTEGER + 2,
	NaN: () => Number.NaN,
	Infinity: () => -Infinity,
	true: () => true,
	null: () => null,
	undefined: () => undefined,
	bigint: () => 5n,
	symbol: () => Symbol("s"),
	function: () => function named() {},
	"anonymous function": () => (() => () => {})(),
	"function without a name": () => own(() => {}, "name", ""),
	"function named by an object": (log) =>
		own(() => {}, "name", {
			toJSON(key) {
				log.push(`name.toJSON ${key}`);
				return { n: 1 };
			},
		}),
	"function named by a number": () => own(() => {}, "name", 7),
	"function named by a bigint": () => own(() => {}, "name", 7n),
	"function named by a proxy": (log) =>
		own(() => {}, "name", spy(log, { a: 1 })),
	"function named with quotes": () => own(() => {}, "name", 'a"\ud800'),
	"function with a throwing name": (log) =>
		getter(
			log,
			"name",
			() => raise("name", RangeError),
			() => {},
		),
	"function with a tag": () => own(() => {}, Symbol.toStringTag, "BigInt"),
	"function with toJSON": (log) =>
		Object.assign(() => {}, { toJSON: () => log.push("fn.toJSON") }),
	"proxied function": (log) => spy(log, function inner() {}),
	class: () => class Named {},
	promise: () => Promise.resolve(1),
	"foreign promise": () => alien("Promise.resolve(1)"),
	"promise with fields": () => Object.assign(Promise.resolve(1), { a: 1 }),
	"tagged thenable": () => ({
		// biome-ignore lint/suspicious/noThenProperty: a library's own promise
		then() {},
		[Symbol.toStringTag]: "Promise",
	}),
	"plain thenable": () => ({
		// biome-ignore lint/suspicious/noThenProperty: a query builder
		then() {},
		a: 1,
	}),
	"class thenable": () =>
		new (class Query {
			a = 1;
			// biome-ignore lint/suspicious/noThenProperty: a query builder
			then() {}
		})(),
	date: () => new Date(1_700_000_000_123),
	"early date": () => new Date(-62_167_219_200_001),
	"year 0": () => new Date(-62_167_219_200_000),
	"leap day": () => new Date(951_868_799_999),
	"before 1970": () => new Date(-1),
	"last short year": () => new Date(253_402_300_799_999),
	"late date": () => new Date(253_402_300_800_000),
	"calendar edges": () =>
		[
			0, 1, 4, 99, 100, 399, 400, 1600, 1900, 1970, 2000, 2024, 2100, 2399,
			9999,
		].flatMap((year) =>
			[
				[0, 1],
				[1, 28],
				[1, 29],
				[2, 1],
				[11, 31],
			].map((day) => {
				const date = new Date(Date.UTC(2000, ...day, 23, 59, 59, 999));
				date.setUTCFullYear(year);
				return date;
			}),
		),
	"invalid date": () => new Date(Number.NaN),
	"date with a field": () => own(new Date(5), "a", 1),
	"date with then": () => own(new Date(5), "then", () => {}),
	"date with a hidden then": () =>
		own(new Date(5), "then", () => {}, { enumerable: false }),
	"date with a tag": () => own(new Date(5), Symbol.toStringTag, "Moment"),
	"date with an event": () =>
		own(new Date(5), "nativeEvent", { isTrusted: true, composedPath() {} }),
	"date with nodeType": () =>
		Object.assign(Object.setPrototypeOf(new Date(5), Node.prototype)),
	"date with toJSON": (log) =>
		own(new Date(5), "toJSON", () => log.push("date.toJSON")),
	"date with a getter": (log) =>
		getter(log, "nativeEvent", () => undefined, new Date(5)),
	"date subclass": () => new Day(5),
	"date as a plain object": () =>
		Object.setPrototypeOf(new Date(5), Object.prototype),
	"date without a prototype": () => Object.setPrototypeOf(new Date(5), null),
	"foreign date": () => alien("new Date(7)"),
	"foreign invalid date": () => alien("new Date(NaN)"),
	"proxied date": (log) => spy(log, new Date(5)),
	"forged date": () => Object.create(Date.prototype),
	"object tagged as a date": () => ({ [Symbol.toStringTag]: "Date", a: 1 }),
	regexp: () => /a"\/b/gi,
	"foreign regexp": () => alien("/x/u"),
	"regexp with a source": (log) =>
		getter(log, "source", () => "own", /real/, false),
	"regexp with an object source": () =>
		own(/real/, "source", { toJSON: () => 1 }),
	"regexp with a tag": () => own(/a/, Symbol.toStringTag, "X"),
	error: () => new Error("e"),
	"error with a code": () =>
		Object.assign(new Failure('q"\ud800'), { code: "E1", secret: 1 }),
	"error with a bad code": () =>
		Object.assign(new Error("e"), { code: Number.NaN, name: 5 }),
	"error with toJSON": (log) =>
		Object.assign(new Error("e"), { toJSON: () => log.push("err.toJSON") }),
	"error with getters": (log) =>
		getter(log, "message", () => raise("m"), new Error("e")),
	"foreign error": () => alien("new TypeError('f')"),
	"error as a plain object": () =>
		Object.setPrototypeOf(new Error("e"), Object.prototype),
	"object made from Error.prototype": () => Object.create(Error.prototype),
	"proxied error": (log) => spy(log, new Error("e")),
	DOMException: () => new DOMException("d", "AbortError"),
	"object tagged as a DOMException": () => ({
		[Symbol.toStringTag]: "DOMException",
		a: 1,
	}),
	Map: () => new Map([[1, 2]]),
	"Map with fields": () => Object.assign(new Map(), { a: 1 }),
	Set: () => new Set([1]),
	"typed array": () => new Uint8Array(2),
	"Node buffer": () => globalThis.Buffer?.from("a") ?? new Uint8Array(1),
	ArrayBuffer: () => new ArrayBuffer(1),
	URL: () => new URL("https://x.y/z"),
	URLSearchParams: () => new URLSearchParams("a=1"),
	AbortSignal: () => new AbortController().signal,
	iterator: () => [1][Symbol.iterator](),
	arguments: () =>
		(function () {
			// biome-ignore lint/complexity/noArguments: its tag is its own
			return arguments;
		})(1, "b"),
	event: () => new Event("click"),
	"plain event": () => ({ isTrusted: true, composedPath() {}, a: 1 }),
	"wrapped event": () =>
		new (class Synthetic {
			nativeEvent = { isTrusted: true, composedPath() {} };
		})(),
	"event with a throwing getter": (log) =>
		getter(log, "nativeEvent", () => raise("native"), { a: 1 }),
	node: () => new Node(),
	"node with fields": () => Object.assign(new Node(), { a: 1 }),
	"object with nodeType": () => ({ nodeType: 1, ownerDocument: 1 }),
	instance: () => new Point(),
	"empty instance": () => new Empty(),
	"private instance": () => new Secret(),
	"empty instance with toJSON": (log) =>
		Object.create({
			toJSON(key) {
				log.push(`toJSON ${key} ${typeof key}`);
				return {};
			},
		}),
	"instance with a tag getter": (log) =>
		new (class {
			a = 1;
			get [Symbol.toStringTag]() {
				log.push("tag");
				return "Foo";
			}
		})(),
	"tag that changes": (log) =>
		Object.create(
			getter(log, Symbol.toStringTag, sequence("Object", "Map", undefined)),
			{ a: { value: 1, enumerable: true } },
		),
	"tag that turns into a promise": (log) =>
		getter(log, Symbol.toStringTag, sequence("A", "A", "Promise"), {
			// biome-ignore lint/suspicious/noThenProperty: recognized late
			then() {},
		}),
	"tag that throws": (log) =>
		getter(log, Symbol.toStringTag, () => raise("tag"), { a: 1 }),
	"plain object with a tag": () => ({ [Symbol.toStringTag]: "Map", a: 1 }),
	"empty plain object with a tag": () => ({ [Symbol.toStringTag]: "Map" }),
	"empty object": () => ({}),
	"empty array": () => [],
	"null prototype": () => nullProto({ a: 1 }),
	"empty null prototype": () => nullProto({}),
	"dictionary with an empty prototype": () => Object.create(nullProto({})),
	"foreign object": () => alien("({ a: 1, b: { c: [new Date(1)] } })"),
	"foreign array": () => alien("[1, { a: 'x' }]"),
	"foreign instance": () => alien("new (class A { x = 1 })()"),
	"frozen object": () => Object.freeze({ a: Object.freeze([1]) }),
	"boxed string": () => Object("a\ud800"),
	"boxed number": () => Object(5),
	"boxed NaN": () => Object(Number.NaN),
	"boxed boolean": () => Object(false),
	"boxed bigint": () => Object(5n),
	"boxed symbol": () => Object(Symbol("s")),
	"foreign boxed string": () => alien("new String('f')"),
	"foreign boxed bigint": () => alien("Object(5n)"),
	"boxed string with toString": (log) =>
		Object.assign(Object("a"), {
			toString() {
				log.push("toString");
				return "own";
			},
		}),
	"boxed number with a hook": (log) =>
		Object.assign(Object(1), {
			[Symbol.toPrimitive](hint) {
				log.push(`toPrimitive ${hint}`);
				return 9;
			},
		}),
	"boxed number that throws": (log) =>
		Object.assign(Object(1), {
			valueOf() {
				log.push("valueOf");
				return raise("valueOf", TypeError);
			},
		}),
	"boxed string with fields": () => Object.assign(Object("a"), { b: 1 }),
	"raw number": () => rawJSON("12345678901234567890.10"),
	"raw string": () => rawJSON('"\\u0061"'),
	"foreign raw": () => alien("JSON.rawJSON?.('1e1000')"),
	"proxied raw": (log) => spy(log, rawJSON("1")),
	hole: withHole,
	"undefined entry": () => ["a", undefined, () => {}],
	"entry that disappears": (log) =>
		getter(log, 1, sequence(1, 1, undefined), [0, 0, 2]),
	"entry that appears twice": (log) =>
		getter(log, 0, sequence("a", "b", "c"), [0]),
	"array that grows while read": (log) =>
		getter(
			log,
			0,
			(list) => {
				if (list.length < 4) list.push("new");
				return "x";
			},
			[0, 1],
		),
	"array with a field": () => Object.assign([1], { extra: undefined }),
	"array subclass": () => List.from([1, "b"]),
	"array with toJSON": (log) =>
		Object.assign([1], { toJSON: () => log.push("array.toJSON") }),
	"array with a tag": () => Object.assign([1], { [Symbol.toStringTag]: "Map" }),
	"array tagged as a promise": () =>
		Object.assign([1], {
			[Symbol.toStringTag]: "Promise",
			// biome-ignore lint/suspicious/noThenProperty: forged
			then() {},
		}),
	"array without a prototype": () => Object.setPrototypeOf([1, 2], null),
	"proxied array": (log) => spy(log, [1, { a: "x" }, []]),
	"proxied object": (log) => spy(log, { a: 1, b: { c: 2 }, d: undefined }),
	"proxied class": (log) => spy(log, new Point()),
	"proxied null prototype": (log) => spy(log, nullProto({ a: 1 })),
	"proxied object with a symbol": (log) => spy(log, { [Symbol("k")]: 1, a: 1 }),
	"proxied object with toJSON": (log) =>
		spy(log, { a: 1, toJSON: (key) => ({ key }) }),
	"proxy in proxy": (log) => spy(log, { in: spy(log, [spy(log, {})]) }),
	"proxy that reorders keys": (log) =>
		spy(
			log,
			{ b: 1, 2: "two", a: 2, 1: "one", "-1": 0, "01": 0 },
			{ ownKeys: () => ["b", "2", "a", "1", "01", "-1"] },
		),
	"proxy with a number after a name": (log) =>
		spy(log, { b: 1, 2: "two" }, { ownKeys: () => ["b", "2"] }),
	"proxy that hides keys": (log) =>
		spy(
			log,
			{ a: 1, b: 2 },
			{
				getOwnPropertyDescriptor: (t, k) =>
					k !== "a" ? Reflect.getOwnPropertyDescriptor(t, k) : undefined,
			},
		),
	"proxy with every member": (log) =>
		spy(log, { a: 1 }, { get: (t, k) => t[k] ?? `any ${String(k)}` }),
	"proxy that has everything": (log) => spy(log, { a: 1 }, { has: () => true }),
	"proxy with a lying prototype": (log) =>
		spy(
			log,
			{ a: 1 },
			{ getPrototypeOf: sequence(Object.prototype, Point.prototype) },
		),
	"proxy with a late prototype": (log) =>
		spy(
			log,
			{},
			{
				getPrototypeOf: sequence(null, null, Point.prototype, Object.prototype),
			},
		),
	"proxy that throws on get": (log) =>
		spy(
			log,
			{ a: 1 },
			{ get: (_t, k) => k === "a" && raise("trap", RangeError) },
		),
	"proxy that throws on has": (log) =>
		spy(log, { a: 1 }, { has: () => raise("has") }),
	"proxy that throws on keys": (log) =>
		spy(log, { a: 1 }, { ownKeys: () => raise("keys") }),
	"another site's window": (log) =>
		spy(
			log,
			{},
			Object.fromEntries(
				["has", "get", "ownKeys", "getOwnPropertyDescriptor"].map((trap) => [
					trap,
					() => raise("blocked", Error, { name: "SecurityError" }),
				]),
			),
		),
	"window that closes late": (log) => {
		const blocked = sequence(...Array(4).fill(false), true);
		return spy(log, nullProto({ a: 1 }), {
			has: (t, k) =>
				k === "toJSON" && blocked()
					? raise("blocked", Error, { name: "SecurityError" })
					: Reflect.has(t, k),
		});
	},
	"revoked proxy": () => {
		const { proxy, revoke } = Proxy.revocable({}, {});
		revoke();
		return remembered(proxy);
	},
	"revoked array": () => {
		const { proxy, revoke } = Proxy.revocable([], {});
		revoke();
		return remembered(proxy);
	},
	getter: (log) => getter(log, "g", () => ({ x: 1 })),
	"getter that throws": (log) => getter(log, "g", () => raise("g", TypeError)),
	"getter that throws nothing": (log) =>
		getter(log, "g", () => {
			throw undefined;
		}),
	"getter that turns bad": (log) => getter(log, "g", sequence(1, Number.NaN)),
	"getter that turns good": (log) => getter(log, "g", sequence(Number.NaN, 1)),
	"getter that deletes the next field": (log) =>
		own(
			getter(log, "g", (o) => {
				delete o.z;
				return 1;
			}),
			"z",
			1,
		),
	"getter that adds a field": (log) =>
		getter(log, "g", (o) => {
			o.added = new Map();
			return 1;
		}),
	"nested getters": (log) =>
		getter(
			log,
			"b",
			() => 2,
			getter(log, "a", () =>
				getter(log, "inner", () => [getter(log, "leaf", () => 1)]),
			),
		),
	"hidden getter": (log) => getter(log, "g", () => 1, { a: 1 }, false),
	"inherited getter": (log) =>
		Object.assign(Object.create(getter(log, "g", () => 1)), { a: 1 }),
	"proto key": () => own({ a: 1 }, "__proto__", { bad: 1 }),
	"proto key with a bad value": () => own({ a: 1 }, "__proto__", new Map()),
	"proto key with a getter": (log) =>
		getter(log, "__proto__", () => Symbol("p")),
	"only a proto key": () => own({}, "__proto__", 1),
	"instance with a proto key": () => own(new Empty(), "__proto__", 1),
	"marker field": () => ({ [MARKER]: "date", [PAYLOAD]: "2020-01-01" }),
	"undefined marker field": () => ({ a: 1, [MARKER]: undefined }),
	"marker field with a function": () => ({ [MARKER]: () => {}, a: 1 }),
	"marker of a marker": () => ({
		[MARKER]: "record",
		[PAYLOAD]: { [MARKER]: "record", [PAYLOAD]: {} },
	}),
	"hidden marker field": () =>
		own({ a: 1 }, MARKER, "date", { enumerable: false }),
	"marker field that toJSON drops": () => ({ [MARKER]: { toJSON() {} } }),
	"marker field with raw JSON": () => ({ [MARKER]: rawJSON("1") }),
	"inherited names": () => ({
		toString: "text",
		constructor: { valueOf: 1, a: [new Date(2)] },
		a: { v: true },
	}),
	"integer keys": () => ({
		b: 1,
		10: "x",
		9: "y",
		"-1": 0,
		"01": 0,
		4294967295: 1,
		4294967294: 2,
	}),
	"odd keys": () => ({
		"": 1,
		'q"': 2,
		"\n": 3,
		"\ud800": 4,
		"a.b": 5,
		constructor: 6,
		toString: 7,
		"forgeframe:text": 8,
	}),
	"symbol key": () => ({ [Symbol("k")]: new Map(), a: 1 }),
	"hidden field": () => own({ a: 1 }, "h", new Map(), { enumerable: false }),
	"undefined field": () => ({ a: undefined, b: 1 }),
	"toJSON to a scalar": (log) => ({
		toJSON(key) {
			log.push(`toJSON ${key} ${typeof key} ${Object.keys(this)}`);
			return key;
		},
	}),
	"toJSON to undefined": () => ({ toJSON() {} }),
	"toJSON to itself": () => ({
		a: 1,
		toJSON() {
			return this;
		},
	}),
	"toJSON to its own child": () => ({
		child: { a: 1 },
		toJSON() {
			return this.child;
		},
	}),
	"toJSON around itself": () => ({
		toJSON() {
			return [{ self: this }];
		},
	}),
	"toJSON to another toJSON": () => ({
		toJSON: () => ({ toJSON: () => "twice", a: 1 }),
	}),
	"toJSON to a nested toJSON": (log) => ({
		toJSON: () => ({ in: { toJSON: (key) => log.push(`inner ${key}`) } }),
	}),
	"toJSON to a date": () => ({ toJSON: () => new Date(5) }),
	"toJSON to a boxed value": () => ({ toJSON: () => Object("b") }),
	"toJSON to raw JSON": () => ({ toJSON: () => rawJSON("1.0") }),
	"toJSON to a function": () => ({ toJSON: () => () => {} }),
	"toJSON to an error": () => ({ toJSON: () => new Error("j") }),
	"toJSON to a promise": () => ({ toJSON: () => Promise.resolve(2) }),
	"toJSON to a regexp": () => ({ toJSON: () => /j/ }),
	"toJSON to an array": () => ({ toJSON: () => [1, { a: 2 }] }),
	"toJSON to NaN": () => ({ toJSON: () => Number.NaN }),
	"toJSON to a bigint": () => ({ toJSON: () => 5n }),
	"toJSON to a symbol": () => ({ toJSON: () => Symbol("j") }),
	"toJSON to a Map": () => ({ toJSON: () => new Map() }),
	"toJSON to a window": (log) => ({
		toJSON: () => atoms["another site's window"](log),
	}),
	"toJSON to a proxy": (log) => ({ toJSON: () => spy(log, { a: [1] }) }),
	"toJSON that throws": () => ({ toJSON: () => raise("json", TypeError) }),
	"toJSON getter": (log) =>
		getter(log, "toJSON", () => (key) => ({ key }), { a: 1 }),
	"toJSON getter to nothing": (log) =>
		getter(log, "toJSON", () => undefined, { a: 1 }),
	"toJSON getter that throws": (log) =>
		getter(log, "toJSON", () => raise("tj")),
	"toJSON as data": () => ({ toJSON: "text", a: 1 }),
	"empty toJSON as data": () => Object.assign(new Empty(), { toJSON: 1 }),
	"map with toJSON": () => Object.assign(new Map(), { toJSON: () => [1] }),
	"toJSON that changes its owner": (log) => {
		const owner = { list: [1, 2], z: 1 };
		owner.first = {
			toJSON() {
				log.push("change");
				owner.list.push(new Map());
				delete owner.z;
				return 1;
			},
		};
		return { first: owner.first, list: owner.list, owner };
	},
	cycle: () => {
		const value = { a: [{}] };
		value.a[0].up = value;
		return value;
	},
	"array cycle": () => {
		const value = [1, []];
		value[1].push(value);
		return value;
	},
	"cycle through toJSON": () => {
		const value = { toJSON: () => ({ list: [value] }) };
		return value;
	},
	"cycle through a Map's toJSON that goes away": (log) => {
		const value = new Map();
		const convert = () => ({ in: value });
		return getter(log, "toJSON", sequence(convert, undefined), value);
	},
	"cycle that turns into an event": (log) => {
		const event = { isTrusted: true, composedPath() {} };
		const value = new Point();
		value.up = value;
		return getter(log, "nativeEvent", sequence(undefined, event), value);
	},
	"date that was a promise": (log) => {
		const value = getter(
			log,
			Symbol.toStringTag,
			sequence("Promise", undefined),
			new Date(5),
		);
		return own(value, "then", () => {});
	},
	"cycle beside a bad value": () => {
		const value = { bad: undefined, up: null, late: Number.NaN };
		value.up = value;
		return value;
	},
	shared: () => {
		const part = { p: [1] };
		return { a: part, b: [part, part], c: { part } };
	},
	"shared getter": (log) => {
		const part = getter(log, "s", () => 1);
		return [part, part, { part }];
	},
	"shared function": () => {
		const fn = () => {};
		return [fn, { fn }, fn];
	},
	"shared promise": () => {
		const promise = Promise.resolve(1);
		return [promise, promise];
	},
	"shared toJSON": (log) => {
		const part = { toJSON: (key) => ({ count: log.push(`shared ${key}`) }) };
		return [part, part];
	},
	"deep object": () => deep(120, { end: new Date(1) }),
	"deep array": () => deep(120, "end", true),
	"deep cycle": () => {
		const end = {};
		const value = deep(60, end);
		end.up = value.n.n;
		return value;
	},
	"deep bad value": () => deep(40, Symbol("deep")),
	"many functions": () => Array.from({ length: 6 }, () => () => {}),
	"long list": () => Array.from({ length: 70 }, (_, i) => (i % 9 ? i : `${i}`)),
	"list bad at the end": () => [...Array(70).keys(), new Set()],
	"rows with one odd row": () =>
		Array.from({ length: 6 }, (_, id) => ({
			id,
			name: `n${id}`,
			tags: ["a"],
			at: id === 4 ? null : new Date(id),
		})),
};
class Node {
	get nodeType() {
		return 1;
	}
	get ownerDocument() {
		return null;
	}
}

/** Where a value can be. Each wraps one value and says how user code sees it. */
export const places = {
	root: (_log, value) => value,
	entry: (_log, value) => [value],
	"later entry": (_log, value) => ["a", { b: 1 }, value, "z"],
	field: (_log, value) => ({ v: value }),
	"field before others": (log, value) =>
		getter(log, "after", () => "z", { v: value }),
	"numeric field": (_log, value) => ({ z: 1, 3: value, 1: "one" }),
	"proto field": (_log, value) => own({ a: 1 }, "__proto__", value),
	"record beside a marker": (_log, value) => ({ [MARKER]: "date", v: value }),
	"the marker field": (_log, value) => ({ [MARKER]: value, v: 1 }),
	"toJSON result": (log, value) => ({
		toJSON(key) {
			log.push(`place ${key}`);
			return value;
		},
	}),
	"inside a toJSON result": (_log, value) => ({
		toJSON: () => ({ in: [value] }),
	}),
	"behind a proxy": (log, value) => spy(log, { v: value }),
	"in a proxied array": (log, value) => spy(log, [value]),
	"behind a getter": (log, value) => getter(log, "v", () => value),
	"in an instance": (_log, value) => Object.assign(new Point(), { v: value }),
	"in a null prototype": (_log, value) => nullProto({ v: value }),
	twice: (_log, value) => ({ a: value, b: [value] }),
	"before a bad value": (_log, value) => [value, Number.NaN],
	"after a bad value": (_log, value) => ({ bad: new Map(), v: value }),
	"before a function": (_log, value) => [() => {}, value, () => {}],
	"beside a bigint": (_log, value) => [5n, value, { b: 6n }],
	"beside raw JSON": (_log, value) => ({ r: rawJSON("1.00"), v: value }),
	"deep down": (_log, value) => deep(12, [value]),
	"in a foreign object": (_log, value) =>
		Object.assign(alien("({ a: 1 })"), { v: value }),
};

const ABSENT = Symbol("absent");
/** What a page can do to built-ins. Each reports what then runs. */
export const patches = {
	none: () => [],
	"BigInt toJSON": (log) => [
		[
			BigInt.prototype,
			"toJSON",
			function (key) {
				log.push(`big ${key} ${typeof this}`);
				return `${this}n`;
			},
		],
	],
	"BigInt toJSON to undefined": () => [
		[BigInt.prototype, "toJSON", () => undefined],
	],
	"BigInt toJSON that throws": () => [
		[BigInt.prototype, "toJSON", () => raise("big", RangeError)],
	],
	"Array toJSON": (log) => [
		[
			Array.prototype,
			"toJSON",
			function (key) {
				log.push(`array ${key} ${this.length}`);
				return [...this];
			},
		],
	],
	"Array toJSON to text": () => [
		[
			Array.prototype,
			"toJSON",
			function () {
				return `list of ${this.length}`;
			},
		],
	],
	"Object toJSON": (log) => [
		[
			Object.prototype,
			"toJSON",
			function (key) {
				if (typeof this === "object")
					log.push(`object ${key} ${Object.keys(this)}`);
				return this;
			},
		],
	],
	"String toJSON": (log) => [
		[
			String.prototype,
			"toJSON",
			(key) => {
				log.push(`string ${key}`);
				return "s";
			},
		],
	],
	"Date toJSON": (log) => [
		[
			Date.prototype,
			"toJSON",
			() => {
				log.push("Date.toJSON");
				return "local";
			},
		],
	],
	// As hardened pages do. The key then makes an ordinary field.
	"no __proto__ accessor": () => [[Object.prototype, "__proto__", ABSENT]],
	// WebKit prints a bound function like a native one.
	"bound Date methods": () =>
		[function getTime() {}, function toISOString() {}].map(({ name }) => [
			Date.prototype,
			name,
			{ [name]: () => (name === "getTime" ? 77 : "bound") }[name].bind(),
		]),
	"Date methods behind getters": (log) =>
		["getTime", "toISOString"].map((name) => {
			const method = Date.prototype[name];
			const get = () => {
				log.push(`${name} read`);
				return method;
			};
			return [Date.prototype, name, undefined, { get, set: undefined }];
		}),
	"dates are errors": () => [
		[
			Error,
			Symbol.hasInstance,
			(value) => Object.prototype.toString.call(value) === "[object Date]",
		],
	],
	"function source that throws": () => [
		[Function.prototype, "toString", () => raise("source", RangeError)],
	],
	"string tag": (log) => [
		[
			String.prototype,
			Symbol.toStringTag,
			undefined,
			{ get: () => log.push("string tag") && "String", set: undefined },
		],
	],
	"number tag": (log) => [
		[
			Number.prototype,
			Symbol.toStringTag,
			undefined,
			{ get: () => log.push("number tag") && "Number", set: undefined },
		],
	],
	"boolean tag": (log) => [
		[
			Boolean.prototype,
			Symbol.toStringTag,
			undefined,
			{ get: () => log.push("boolean tag") && "Boolean", set: undefined },
		],
	],
	"no Array includes or at": () => [
		[Array.prototype, "includes", ABSENT],
		[Array.prototype, "at", ABSENT],
	],
	"Array includes anything": () => [
		[Array.prototype, "includes", () => true],
		[Array.prototype, "indexOf", () => 0],
	],
	// Some libraries that pretend another time or time zone replace it.
	"Date getTime": () => [[Date.prototype, "getTime", () => 86_400_000]],
	"Date getTime to NaN": () => [[Date.prototype, "getTime", () => Number.NaN]],
	// As a frozen prototype does: a field with that name cannot be assigned.
	"fixed inherited fields": () =>
		["toString", "constructor", "v", "a"].map((key) => [
			Object.prototype,
			key,
			Object.prototype[key] ?? "inherited",
			{ writable: false },
		]),
	"inherited setters": (log) =>
		["v", "a", "after", "x"].map((key) => [
			Object.prototype,
			key,
			undefined,
			{
				get: () => undefined,
				set: (value) => log.push(`set ${key} ${typeof value}`),
			},
		]),
	"Date toISOString": () => [
		[
			Date.prototype,
			"toISOString",
			function () {
				return `iso ${this.getTime()}"`;
			},
		],
	],
	"Date then": () => [[Date.prototype, "then", () => {}]],
	"Date tag": () => [[Date.prototype, Symbol.toStringTag, "Moment"]],
	"Date event": () => [
		[Date.prototype, "nativeEvent", { isTrusted: true, composedPath() {} }],
	],
	"Date node": () => [
		[Date.prototype, "nodeType", 1],
		[Date.prototype, "ownerDocument", 1],
	],
	"Date isTrusted": () => [
		[Date.prototype, "isTrusted", true],
		[Date.prototype, "composedPath", () => {}],
	],
};
/** Installs a patch while `run` runs. */
export function patched(name, log, run) {
	const undo = patches[name](log).map(([target, key, value, attributes]) => {
		const native = Object.getOwnPropertyDescriptor(target, key);
		if (value === ABSENT) delete target[key];
		else
			Object.defineProperty(target, key, {
				configurable: true,
				...(attributes && "set" in attributes
					? attributes
					: { value, writable: true, ...attributes }),
			});
		return () =>
			native ? Object.defineProperty(target, key, native) : delete target[key];
	});
	try {
		return run();
	} finally {
		for (const restore of undo) restore();
	}
}

/* ---------- schemas shaped after a value ---------- */
const isList = (value) => !proxies.has(value) && Array.isArray(value);
/** Reads plain data only, so building a schema runs no user code. */
const plainFields = (value) => {
	if (
		typeof value !== "object" ||
		value === null ||
		isList(value) ||
		proxies.has(value)
	)
		return undefined;
	return Object.entries(Object.getOwnPropertyDescriptors(value))
		.filter(([, d]) => "value" in d)
		.map(([key, d]) => [key, d.value]);
};
function schemaFor(r, prop, value, log, depth = 4) {
	const nest = (v) => schemaFor(r, prop, v, log, depth - 1);
	const checked = () =>
		prop.function({
			args: [prop.string()],
			...(r.chance(0.5) && { returns: prop.number() }),
		});
	const anything = () =>
		r.pick([
			() => prop.any(),
			checked,
			() => prop.array(checked()),
			() => prop.record(checked()),
			() => prop.promise(prop.string()),
			() => ({
				"~standard": {
					version: 1,
					vendor: "x",
					validate: (v) => ({ value: v }),
				},
			}),
		])();
	// Another library's schema can be a Proxy, which sees each read.
	if (r.chance(0.05))
		return spy(log, {
			"~standard": { version: 1, vendor: "x", validate: (v) => ({ value: v }) },
		});
	if (depth <= 0 || r.chance(0.1)) return anything();
	if (typeof value === "function")
		return r.chance(0.8) ? checked() : prop.function.unchecked();
	if (isList(value)) {
		const entries = Array.from(
			{ length: Math.min(value.length, 8) },
			(_, i) => Object.getOwnPropertyDescriptor(value, i)?.value,
		);
		return r.chance(0.5) || entries.length === 0
			? prop.array(entries.length ? nest(r.pick(entries)) : checked())
			: prop.tuple(...entries.map(nest));
	}
	const fields = plainFields(value);
	if (!fields) return anything();
	if (r.chance(0.25))
		return prop.record(fields.length ? nest(r.pick(fields)[1]) : checked());
	const shape = {};
	for (const [key, entry] of fields) own(shape, key, nest(entry));
	return prop.object(shape);
}

/* ---------- cases ---------- */
const names = Object.keys(atoms);
const placeNames = Object.keys(places);
const patchNames = Object.keys(patches);
/**
 * A case makes the same value each time, for one version at a time.
 * `schemaSeed` picks the schema, which each version builds with its own `prop`.
 */
export const makeCase = (name, patch, build, schemaSeed, bridged = false) => ({
	name,
	/** Whether to also send it through a function bridge, which takes longer. */
	bridged,
	patch,
	make(prop) {
		const log = [];
		const value = build(log);
		const schema =
			schemaSeed === undefined
				? undefined
				: schemaFor(rng(schemaSeed), prop, value, log);
		return { log, value, schema };
	},
});

export function* edgeCases() {
	let seed = 1;
	// Every kind of value in every place, without and with a schema.
	for (const atom of names)
		for (const place of placeNames)
			for (const schema of [undefined, seed++])
				yield makeCase(
					`${atom} | ${place}${schema ? " | schema" : ""}`,
					"none",
					(log) => places[place](log, atoms[atom](log)),
					schema,
					true,
				);
	// Every change to a built-in with every kind of value.
	for (const patch of patchNames.slice(1))
		for (const atom of names)
			for (const place of [
				"root",
				"later entry",
				"field before others",
				"proto field",
				"toJSON result",
				"beside a bigint",
				"beside raw JSON",
			])
				yield makeCase(`${atom} | ${place} | ${patch}`, patch, (log) =>
					places[place](log, atoms[atom](log)),
				);
	// Every pair, because which problem wins depends on both.
	for (const a of names)
		for (const b of names) {
			const listed = seed++ % 2 === 0;
			yield makeCase(`${a} + ${b}`, "none", (log) =>
				listed
					? [atoms[a](log), atoms[b](log)]
					: { a: atoms[a](log), b: atoms[b](log) },
			);
		}
	for (const [atom, create] of Object.entries(endlessAtoms))
		for (const place of ["root", "field", "later entry", "toJSON result"])
			yield makeCase(`${atom} | ${place}`, "none", (log) =>
				places[place](log, create()),
			);
}

/**
 * Values without an end. A walk must stop where one that recurses runs out of
 * stack, so these give up long after that.
 */
const endless = (step) => () => {
	let depth = 0;
	const next = () => {
		if (depth++ > 200_000) throw new Error("the walk never stops");
		return step(next);
	};
	return next();
};
const endlessAtoms = {
	"endless toJSON": endless((next) => ({ toJSON: () => ({ in: next() }) })),
	"endless toJSON lists": endless((next) => ({ toJSON: () => [1, next()] })),
	"endless getter": endless((next) => ({
		get in() {
			return next();
		},
	})),
	"endless proxy": endless(
		(next) =>
			new Proxy(
				{ in: 1 },
				{ get: (_, key) => (key === "in" ? next() : undefined) },
			),
	),
};

export function randomCase(seed) {
	const r = rng(seed);
	const patch = r.chance(0.12) ? r.pick(patchNames) : "none";
	const valueSeed = r.int(2 ** 31);
	return makeCase(
		`random ${seed}${patch === "none" ? "" : ` | ${patch}`}`,
		patch,
		(log) => {
			const v = rng(valueSeed);
			const made = [];
			const grow = (depth) => {
				// The same object in two places, or an ancestor's own child.
				if (made.length && v.chance(0.06)) return v.pick(made);
				let value;
				if (v.chance(0.05)) return new Date(v.int(4e14) - 1e14 + v.int(1000));
				if (depth <= 0 || v.chance(0.25))
					value = atoms[v.chance(0.6) ? v.pick(COMMON) : v.pick(names)](log);
				else if (v.chance(0.2))
					value = places[v.pick(placeNames)](log, grow(depth - 1));
				else if (v.chance(0.4))
					value = Array.from({ length: v.int(5) }, () => grow(depth - 1));
				else {
					value = v.chance(0.1) ? new Point() : {};
					for (let i = v.int(6); i-- > 0; ) {
						const key = v.pick(KEYS);
						const entry = grow(depth - 1);
						if (v.chance(0.08)) getter(log, key, () => entry, value);
						else own(value, key, entry);
					}
					if (v.chance(0.01)) value.loop = value;
					if (v.chance(0.05)) value = spy(log, value);
				}
				if (typeof value === "object" && value !== null) made.push(value);
				return value;
			};
			return grow(4);
		},
		r.chance(0.5) ? r.int(2 ** 31) : undefined,
		seed % 2 === 0,
	);
}
/** Values that cross, so that most random cases get far. */
const COMMON = [
	"string",
	"quoted string",
	"zero",
	"float",
	"true",
	"null",
	"undefined field",
	"function",
	"date",
	"date",
	"regexp",
	"error",
	"promise",
	"integer keys",
	"boxed string",
	"toJSON to an array",
	"marker field",
	"empty object",
	"raw number",
	"surrogate pair",
	"instance",
];
const KEYS = [
	"id",
	"name",
	"a",
	"b",
	"0",
	"7",
	"10",
	"constructor",
	"toString",
	"__proto__",
	"then",
	"toJSON",
	"nativeEvent",
	MARKER,
	PAYLOAD,
	'q"',
	"length",
	"forgeframe:text",
];

/* ---------- messages that no ForgeFrame sender writes ---------- */
export function wireValue(seed) {
	const r = rng(seed);
	const go = (depth) => {
		if (depth <= 0 || r.chance(0.3))
			return r.pick([
				"a",
				"",
				0,
				1.5,
				true,
				null,
				"2020-01-01T00:00:00.000Z",
				"bad date",
			]);
		if (r.chance(0.3))
			return Array.from({ length: r.int(4) }, () => go(depth - 1));
		if (r.chance(0.5)) {
			const type = r.pick([
				"date",
				"regexp",
				"record",
				"error",
				"function",
				"promise",
				"undefined",
				"bigint",
				"record",
				null,
				5,
			]);
			const marker = { [MARKER]: type };
			const payload = {
				date: () => r.pick(["2020-01-01T00:00:00.000Z", null, "x", 5]),
				regexp: () =>
					r.pick([
						{ source: "a+", flags: "gi" },
						{ source: "(", flags: "" },
						{ source: "a", flags: "zz" },
						{},
						"a",
						null,
					]),
				record: () =>
					r.pick([
						go(depth - 1),
						{ [MARKER]: "date", [PAYLOAD]: go(depth - 1) },
						{},
						[],
					]),
				error: () =>
					r.pick([
						{ message: "m", cause: { name: "N", code: 5 } },
						{ message: 5, code: "CLOSED" },
						{ message: "m", code: "X", cause: null },
						[],
						{},
					]),
			}[type];
			if (payload && r.chance(0.93)) marker[PAYLOAD] = payload();
			if ((type === "function" || type === "promise") && r.chance(0.93))
				Object.assign(marker, {
					id: r.pick(["f1", "f2", 5]),
					name: r.pick(["n", "", null]),
				});
			if (r.chance(0.2)) marker.extra = go(depth - 1);
			return marker;
		}
		const value = {};
		for (let i = r.int(5); i-- > 0; ) own(value, r.pick(KEYS), go(depth - 1));
		return value;
	};
	return go(5);
}
export { schemaFor };
