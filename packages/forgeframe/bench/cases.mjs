import vm from "node:vm";
import { rng } from "./rng.mjs";

const foreign = (log, name, validate) => ({
	"~standard": {
		version: 1,
		vendor: "x",
		validate: (v) => {
			log.push(`foreign:${name}`);
			return validate(v);
		},
	},
});
/** An array without its middle entry. */
const withHole = (first, last) => {
	const list = [first];
	list[2] = last;
	return list;
};
class Point {
	constructor() {
		this.x = 1;
		this.y = 2;
	}
	sum() {
		return 3;
	}
}
class Empty {}
class Priv {
	#a = 1;
	get a() {
		return this.#a;
	}
}
class WithJson {
	constructor() {
		this.a = 1;
	}
	toJSON() {
		return {};
	}
}
const other = vm.createContext({});
const alien = (code) => vm.runInContext(code, other);
const getter = (log, key, value, extra = {}) =>
	Object.defineProperty({ ...extra }, key, {
		enumerable: true,
		configurable: true,
		get() {
			log.push(`get:${key}`);
			if (value instanceof Error) throw value;
			return typeof value === "function" ? value() : value;
		},
	});

/* ---------- seeded random schemas and values ---------- */
const KEYS = [
	"id",
	"name",
	"a",
	"b",
	"tags",
	"0",
	"7",
	"constructor",
	"toString",
	"__proto__",
	"then",
	"toJSON",
	"long key",
];
const own = (o, k, v) =>
	Object.defineProperty(o, k, {
		value: v,
		enumerable: true,
		configurable: true,
		writable: true,
	});
// Each schema gets a description of its own, so generated values never depend on an implementation's internals.
function randomSchema(r, prop, log, depth) {
	const S = (kind, schema, more) => ({ kind, schema, ...more });
	const nest = () => randomSchema(r, prop, log, depth - 1);
	const of = (xs) => xs.map((x) => x.schema);
	const leaf = [
		() => {
			let s = prop.string();
			if (r.chance(0.3)) s = s.trim();
			if (r.chance(0.3)) s = s.min(r.int(3));
			if (r.chance(0.2)) s = s.max(2 + r.int(5));
			if (r.chance(0.15))
				s = s.pattern(r.pick([/^a/, /b/g, /a/y, /^[ab ]+$/i]));
			if (r.chance(0.05)) s = s.email();
			if (r.chance(0.05)) s = s.url();
			return S("string", s);
		},
		() => {
			let s = prop.number();
			if (r.chance(0.3)) s = s.int();
			if (r.chance(0.3)) s = s.min(r.int(3));
			if (r.chance(0.2)) s = s.max(5);
			if (r.chance(0.1)) s = s.positive();
			return S("number", s);
		},
		() => S("boolean", prop.boolean()),
		() => S("date", prop.date()),
		() => S("date", prop.date().min(new Date(5))),
		() => S("any", prop.any()),
		() => {
			const v = r.pick(["a", 1, 0, true, NaN]);
			return S("one", prop.literal(v), { of: [v] });
		},
		() => {
			const v = r.pick([
				["a", "b"],
				[1, 2],
				[NaN, "ab"],
			]);
			return S("one", prop.enum(v), { of: v });
		},
		() => S("function", prop.function.unchecked()),
		() => S("error", prop.error()),
		() => S("regexp", prop.regexp()),
		() => S("promise", prop.promise(prop.string())),
		() =>
			S(
				"foreign",
				foreign(log, "id", (value) => ({ value })),
			),
		() =>
			S(
				"foreign",
				foreign(log, "upper", (v) =>
					typeof v === "string"
						? { value: v.toUpperCase() }
						: { issues: [{ message: "no", path: ["q", { key: "k" }] }] },
				),
			),
		() =>
			S(
				"foreign",
				foreign(log, "grow", (v) =>
					typeof v === "string" ? { value: `${v}!` } : { value: v },
				),
			),
	];
	const object = (strict) => {
		const fields = new Map(),
			shape = {};
		for (let i = r.int(5); i-- > 0; ) {
			const k = r.pick(KEYS),
				f = nest();
			fields.set(k, f);
			own(shape, k, f.schema);
		}
		const s = prop.object(shape);
		return S("object", strict && r.chance(0.2) ? s.strict() : s, { fields });
	};
	const composite = [
		() => {
			const item = nest();
			let s = prop.array(item.schema);
			if (r.chance(0.2)) s = s.min(r.int(3));
			if (r.chance(0.2)) s = s.max(1 + r.int(3));
			return S("array", s, { item });
		},
		() => {
			const items = Array.from({ length: r.int(4) }, nest);
			return S("tuple", prop.tuple(...of(items)), { items });
		},
		() => object(true),
		() => object(false),
		() => {
			const item = nest();
			return S("record", prop.record(item.schema), { item });
		},
		() => {
			const items = Array.from({ length: 1 + r.int(3) }, nest);
			try {
				return S("union", prop.union(...of(items)), { items });
			} catch {
				return S("any", prop.any()); /* a promise in a union is refused */
			}
		},
	];
	// Foreign schemas are rarer than the built-in ones.
	const d =
		depth > 0 && r.chance(0.62)
			? r.pick(composite)()
			: leaf[r.chance(0.12) ? 12 + r.int(3) : r.int(12)]();
	if (d.kind !== "foreign") {
		if (r.chance(0.25)) {
			d.schema = d.schema.optional();
			d.absent = true;
		}
		if (r.chance(0.15)) {
			d.schema = d.schema.nullable();
			d.nullable = true;
		}
		if (r.chance(0.18)) {
			d.absent = true;
			const v = r.pick([
				"a",
				" ab ",
				1,
				0,
				[],
				["a"],
				{},
				{ a: "a", b: 1 },
				new Date(9),
				null,
				true,
			]);
			d.schema = r.chance(0.5)
				? d.schema.default(v)
				: d.schema.default(() => {
						log.push("default");
						return r.chance(0.1) ? undefined : v;
					});
		}
	}
	return d;
}
const SCALARS = [
	"a",
	"b",
	"ab",
	" a ",
	"  ",
	"",
	"a@b.co",
	"https://a.b/c",
	0,
	-0,
	1,
	2,
	1.5,
	-3,
	9,
	NaN,
	Infinity,
	true,
	false,
	null,
	undefined,
	5n,
];
function randomValue(r, log, depth) {
	if (depth <= 0 || r.chance(0.4))
		return r.chance(0.8)
			? r.pick(SCALARS)
			: r.pick([
					() => new Date(r.int(12)),
					() => new Date(NaN),
					() => /a/g,
					() => new Error("e"),
					() => Promise.resolve(1),
					() => function cb() {},
					() => Symbol("s"),
					() => new Map([[1, 2]]),
					() => new Point(),
					() => new Empty(),
					() => new Priv(),
					() => new WithJson(),
					() => new URL("https://x.y/z"),
					() => alien("({a:'a',b:1})"),
					() => alien("['a','b']"),
					() => alien("new Date(7)"),
					() => Object.create({ a: "a" }),
					() => new String("a"),
				])();
	if (r.chance(0.4)) {
		const a = [];
		for (let i = r.int(4); i-- > 0; ) a.push(randomValue(r, log, depth - 1));
		if (r.chance(0.08)) a.length += 1;
		if (r.chance(0.05)) a.extra = 1;
		return a;
	}
	const o = r.chance(0.08)
		? Object.create(null)
		: r.chance(0.05)
			? new Point()
			: {};
	for (let i = r.int(6); i-- > 0; ) {
		const k = r.pick(KEYS);
		const v = randomValue(r, log, depth - 1);
		if (r.chance(0.06))
			Object.defineProperty(o, k, {
				enumerable: true,
				configurable: true,
				get() {
					log.push(`get:${k}`);
					return v;
				},
			});
		else if (r.chance(0.05))
			Object.defineProperty(o, k, {
				enumerable: false,
				configurable: true,
				value: v,
			});
		else own(o, k, v);
	}
	if (r.chance(0.05)) o[Symbol("k")] = 1;
	if (r.chance(0.03)) o[Symbol.toStringTag] = r.pick(["Map", "Foo"]);
	if (r.chance(0.04)) o.self = o;
	if (r.chance(0.05)) Object.freeze(o);
	return o;
}
/* A value shaped after the schema, so that most cases get past the root. */
function fittingValue(r, d, log, depth) {
	if (r.chance(0.07)) return randomValue(r, log, 1);
	if (d.absent && r.chance(0.3)) return undefined;
	if (d.nullable && r.chance(0.3)) return null;
	const nest = (x) => fittingValue(r, x, log, depth - 1);
	switch (d.kind) {
		case "foreign":
			return r.pick(["A", "a", 1]);
		case "string":
			return r.pick(["a", "ab", " a", "b", "aab "]);
		case "number":
			return r.pick([1, 2, 3, 5]);
		case "boolean":
			return r.chance(0.5);
		case "date":
			return new Date(5 + r.int(3));
		case "function":
			return function cb() {};
		case "one":
			return r.pick(d.of);
		case "error":
			return new TypeError("t");
		case "regexp":
			return /x/;
		case "promise":
			return Promise.resolve("a");
		case "array":
			return Array.from({ length: r.int(4) }, () => nest(d.item));
		case "tuple":
			return d.items.map(nest);
		case "union":
			return nest(r.pick(d.items));
		case "record": {
			const o = {};
			for (let i = r.int(4); i-- > 0; ) own(o, r.pick(KEYS), nest(d.item));
			return o;
		}
		case "object": {
			const o = r.chance(0.06) ? new Point() : {};
			const ks = [...d.fields.keys()];
			if (r.chance(0.25)) ks.reverse();
			for (const k of ks) {
				if (r.chance(0.05)) continue;
				const v = nest(d.fields.get(k));
				if (v === undefined && r.chance(0.6)) continue;
				if (r.chance(0.05))
					Object.defineProperty(o, k, {
						enumerable: r.chance(0.7),
						configurable: true,
						get() {
							log.push(`get:${k}`);
							return v;
						},
					});
				else own(o, k, v);
			}
			if (r.chance(0.25)) own(o, r.pick(KEYS), randomValue(r, log, 1));
			if (r.chance(0.04)) o[Symbol("k")] = 1;
			return o;
		}
		default:
			return randomValue(r, log, 1);
	}
}
function mutate(r, value, log) {
	let v = value;
	for (let i = 0; i < 3; i++) {
		if (typeof v !== "object" || v === null || v instanceof Date) return;
		const ks = Object.keys(v);
		if (ks.length && r.chance(0.5) && typeof v[ks[0]] === "object") {
			v = v[r.pick(ks)];
			continue;
		}
		const k = ks.length ? r.pick(ks) : "a";
		try {
			r.pick([
				() => {
					v[k] = r.pick(SCALARS);
				},
				() => {
					delete v[k];
				},
				() => {
					own(v, "zz", 1);
				},
				() => {
					v[Symbol("m")] = 1;
				},
				() => {
					const c = v[k];
					Object.defineProperty(v, k, {
						enumerable: true,
						configurable: true,
						get() {
							log.push(`get:${k}`);
							return c;
						},
					});
				},
				() => {
					Object.defineProperty(v, k, { enumerable: false });
				},
				() => {
					Object.setPrototypeOf(v, Point.prototype);
				},
				() => {
					Object.setPrototypeOf(v, null);
				},
				() => {},
			])();
		} catch {}
		return;
	}
}
/**
 * A union of near-identical branches, whose fields differ only in how they
 * treat a text. An earlier branch can then accept, and change, the output of a
 * later one, which independent random branches almost never do.
 */
function siblingCase(seed) {
	return {
		name: `siblings ${seed}`,
		make(prop) {
			const r = rng(seed);
			const log = [];
			const text = () => {
				const s = prop.string();
				return r.pick([
					() => s,
					() => s.trim(),
					() => s.trim(),
					() => s.max(1 + r.int(3)),
					() => s.trim().max(1 + r.int(2)),
					() => s.min(1 + r.int(3)),
					() => s.pattern(/^\S*$/),
					() => s.optional(),
					() => s.default(" q "),
					() => prop.literal("q"),
					() => prop.enum(["q", "ab"]),
					() => prop.union(prop.literal("q"), s.trim()),
				])();
			};
			const size = 1 + r.int(3);
			const names = ["a", "b", "c"].slice(0, size);
			const texts = () => names.map(text);
			const asObject = () => {
				const kept = names.filter(() => r.chance(0.9));
				return prop.object(Object.fromEntries(kept.map((k) => [k, text()])));
			};
			const wrap = r.pick([
				"object",
				"tuple",
				"array",
				"record",
				"text",
				"objects",
				"objectRecord",
			]);
			const branch = {
				object: asObject,
				tuple: () => prop.tuple(...texts()),
				array: () => prop.array(text()),
				record: () => (r.chance(0.5) ? prop.record(text()) : asObject()),
				text,
				objects: () => prop.array(asObject()),
				objectRecord: () => prop.record(asObject()),
			}[wrap];
			let schema = prop.union(
				...Array.from({ length: 2 + r.int(2) }, () => branch()),
			);
			const outer = r.pick(["none", "none", "array", "object"]);
			if (outer === "array") schema = prop.array(schema);
			if (outer === "object") schema = prop.object({ u: schema });
			const one = () => r.pick(["q", " q ", "ab", " ab", "", " ", "abc ", 1]);
			const asValue = () =>
				Object.fromEntries(
					names.filter(() => r.chance(0.85)).map((k) => [k, one()]),
				);
			const inner = {
				object: asValue,
				tuple: () => names.map(one),
				array: () => names.map(one),
				record: () => Object.fromEntries(names.map((k) => [k, one()])),
				text: one,
				objects: () => [asValue()],
				objectRecord: () => ({ k: asValue() }),
			}[wrap]();
			const value = { none: inner, array: [inner], object: { u: inner } }[
				outer
			];
			return { schema, value, log, mutate: (v) => mutate(r, v, log) };
		},
	};
}

/** Every fourth seed is a union of siblings. */
export function randomCase(seed) {
	if (seed % 4 === 3) return siblingCase(seed);
	return {
		name: `seed ${seed}`,
		make(prop) {
			const r = rng(seed);
			const log = [];
			const depth = 1 + r.int(3);
			const d = randomSchema(r, prop, log, depth);
			const schema = d.schema;
			const fit = r.chance(0.8);
			const value = fit
				? fittingValue(r, d, log, depth)
				: randomValue(r, log, depth);
			return { schema, value, log, mutate: (v) => mutate(r, v, log) };
		},
	};
}

/* ---------- hand-written edge cases ---------- */
const edges = [];
const edge = (name, schema, value) =>
	edges.push({
		name,
		make(prop) {
			const log = [];
			return { schema: schema(prop, log), value: value(log), log, mutate() {} };
		},
	});
const P = (p) => p.object({ a: p.string(), b: p.number() });
edge("getter fields read once, in order", P, (l) =>
	Object.defineProperties(
		{},
		{
			b: {
				enumerable: true,
				get() {
					l.push("b");
					return 1;
				},
			},
			a: {
				enumerable: true,
				get() {
					l.push("a");
					return "x";
				},
			},
		},
	),
);
edge("a bad field stops before later getters", P, (l) =>
	getter(l, "b", 1, { a: 5 }),
);
edge("a bad field wins over a later throwing getter", P, (l) =>
	getter(l, "b", new Error("boom"), { a: 5 }),
);
edge("a getter before a bad field is read once", P, (l) =>
	Object.assign(getter(l, "a", "x"), { b: "bad" }),
);
edge(
	"a one-shot getter before a bad row",
	(p) => p.array(P(p)),
	(l) => {
		let used = false;
		return [
			getter(
				l,
				"a",
				() => {
					if (used) throw new Error("read twice");
					used = true;
					return "x";
				},
				{ b: 1 },
			),
			{ a: 1, b: 1 },
		];
	},
);
edge("a throwing getter surfaces its own error", P, (l) =>
	getter(l, "a", new Error("boom"), { b: 1 }),
);
edge("an unknown field's getter runs after declared ones", P, (l) =>
	Object.defineProperties(
		{},
		{
			z: {
				enumerable: true,
				get() {
					l.push("z");
					return 1;
				},
			},
			a: {
				enumerable: true,
				get() {
					l.push("a");
					return "x";
				},
			},
			b: { enumerable: true, value: 1 },
		},
	),
);
edge(
	"a getter that changes each read",
	(p) => p.object({ a: p.number() }),
	(l) => {
		let n = 0;
		return getter(l, "a", () => ++n);
	},
);
edge("a getter that adds a field", P, () => {
	const o = {
		get a() {
			o.late = 1;
			return "x";
		},
		b: 1,
	};
	return o;
});
edge("a getter that deletes a later field", P, () => {
	const o = {
		get a() {
			delete o.b;
			return "x";
		},
		b: 1,
	};
	return o;
});
edge("a lazy getter that replaces itself", P, () => ({
	get a() {
		Object.defineProperty(this, "a", { value: "x" });
		return "x";
	},
	b: 1,
}));
edge(
	"an array getter entry",
	(p) => p.array(p.number()),
	(l) => {
		const a = [1, 2, 3];
		Object.defineProperty(a, 1, {
			enumerable: true,
			get() {
				l.push("get1");
				return 2;
			},
		});
		return a;
	},
);
edge(
	"an array that grows while read",
	(p) => p.array(p.number()),
	() => {
		const a = [1, 2];
		let done = false;
		Object.defineProperty(a, 0, {
			enumerable: true,
			get() {
				if (!done) {
					done = true;
					a.push(3);
				}
				return 1;
			},
		});
		return a;
	},
);
edge("a proxy around plain data", P, () => new Proxy({ a: "x", b: 1 }, {}));
edge(
	"a proxy that invents fields",
	P,
	() =>
		new Proxy(
			{},
			{
				get: (_, k) => (k === "a" ? "x" : 1),
				getOwnPropertyDescriptor: (_, k) =>
					k === "a" || k === "b"
						? { enumerable: true, configurable: true, value: 1 }
						: undefined,
				ownKeys: () => ["a", "b"],
			},
		),
);
edge(
	"a proxy whose get disagrees with its descriptors",
	P,
	() =>
		new Proxy({ a: "x", b: 1 }, { get: (t, k) => (k === "b" ? "bad" : t[k]) }),
);
edge(
	"a proxy whose get gives another valid value",
	P,
	() => new Proxy({ a: "x", b: 1 }, { get: (t, k) => (k === "b" ? 2 : t[k]) }),
);
edge(
	"an array proxy whose get disagrees",
	(p) => p.array(p.number()),
	() => new Proxy([1, 2], { get: (t, k) => (k === "1" ? "bad" : t[k]) }),
);
edge(
	"a record proxy whose get disagrees",
	(p) => p.record(p.number()),
	() => new Proxy({ a: 1 }, { get: (t, k) => (k === "a" ? "bad" : t[k]) }),
);
edge(
	"an unknown field whose get disagrees",
	(p) => p.object({}),
	() => new Proxy({ a: 1 }, { get: (t, k) => (k === "a" ? 2 : t[k]) }),
);
edge(
	"a reactive proxy that wraps what it returns",
	(p) => p.object({ o: P(p), l: p.array(P(p)) }),
	() => {
		const wrap = (o) =>
			new Proxy(o, {
				get: (t, k, r) => {
					const v = Reflect.get(t, k, r);
					return typeof v === "object" && v ? wrap(v) : v;
				},
			});
		return wrap({ o: { a: "x", b: 1 }, l: [{ a: "y", b: 2 }] });
	},
);
edge(
	"another site's window",
	(p) => p.object({}),
	() =>
		new Proxy(
			{},
			{
				has() {
					throw new DOMException("no", "SecurityError");
				},
				getPrototypeOf: () => null,
			},
		),
);
edge(
	"another site's window in a record",
	(p) => p.record(p.any()),
	() =>
		new Proxy(
			{},
			{
				has() {
					throw new DOMException("no", "SecurityError");
				},
				getPrototypeOf: () => null,
			},
		),
);
edge(
	"sparse array, required items",
	(p) => p.array(p.string()),
	() => withHole("a", "b"),
);
edge(
	"sparse array, optional items",
	(p) => p.array(p.string().optional()),
	() => withHole("a", "b"),
);
edge(
	"sparse array, item default",
	(p) => p.array(p.string().default("d")),
	() => withHole("a", "b"),
);
edge(
	"array with an extra field",
	(p) => p.array(p.string()),
	() => Object.assign(["a"], { extra: 1 }),
);
edge(
	"array subclass",
	(p) => p.array(p.string()),
	() => {
		class L extends Array {}
		return L.from(["a"]);
	},
);
edge(
	"array from another window",
	(p) => p.array(p.number()),
	() => alien("[1,2]"),
);
edge(
	"array with a shadowed iterator and map",
	(p) => p.array(p.number()),
	() =>
		Object.assign([1, 2], { [Symbol.iterator]: null, map: null, push: null }),
);
edge("object from another window", P, () => alien("({a:'x',b:1})"));
edge(
	"record from another window",
	(p) => p.record(p.number()),
	() => alien("({a:1})"),
);
edge("null-prototype object", P, () =>
	Object.assign(Object.create(null), { a: "x", b: 1 }),
);
edge(
	"class instance",
	(p) => p.object({ x: p.number(), y: p.number() }),
	() => new Point(),
);
edge(
	"empty class instance",
	(p) => p.object({}),
	() => new Empty(),
);
edge(
	"class instance with private state",
	(p) => p.object({ a: p.number().optional() }),
	() => new Priv(),
);
edge(
	"inherited toJSON",
	(p) => p.object({ a: p.number() }),
	() => new WithJson(),
);
edge(
	"own toJSON function",
	(p) => p.object({ a: p.number() }),
	() => ({
		a: 1,
		toJSON() {
			return 1;
		},
	}),
);
edge(
	"toJSON declared in the shape",
	(p) => p.object({ toJSON: p.any() }),
	() => new WithJson(),
);
edge(
	"Map, Set, RegExp, Promise as object",
	(p) => p.array(p.union(p.object({}), p.any())),
	() => [new Map(), new Set(), /x/, Promise.resolve()],
);
edge(
	"Map as object",
	(p) => p.object({}),
	() => new Map(),
);
edge(
	"RegExp with a plain prototype",
	(p) => p.object({}),
	() => Object.setPrototypeOf(/x/, Object.prototype),
);
edge(
	"plain object tagged Map",
	(p) => p.object({}),
	() => ({ [Symbol.toStringTag]: "Map" }),
);
edge(
	"plain object tagged Foo",
	(p) => p.object({}),
	() => ({ [Symbol.toStringTag]: "Foo" }),
);
edge(
	"AbortSignal as object",
	(p) => p.object({}),
	() => new AbortController().signal,
);
edge("symbol and non-enumerable keys", P, () =>
	Object.defineProperty({ a: "x", b: 1, [Symbol("s")]: 1 }, "hid", {
		value: 2,
	}),
);
edge("non-enumerable declared key", P, () =>
	Object.defineProperty({ a: "x" }, "b", { value: 2 }),
);
edge("inherited declared key", P, () =>
	Object.assign(Object.create({ a: "x" }), { b: 1 }),
);
edge("own __proto__ key, undeclared", P, () =>
	JSON.parse('{"a":"x","b":1,"__proto__":{"q":1}}'),
);
edge(
	"own __proto__ key, declared",
	(p) =>
		p.object(
			JSON.parse('{"__proto__":0}', (k, v) =>
				k === "__proto__" ? p.any() : v,
			),
		),
	() => JSON.parse('{"__proto__":{"q":1}}'),
);
edge(
	"own __proto__ key in a record",
	(p) => p.record(p.any()),
	() => JSON.parse('{"__proto__":{"q":1},"b":2}'),
);
edge(
	"keys named like Object.prototype members",
	(p) =>
		p.object({
			constructor: p.string(),
			hasOwnProperty: p.string().optional(),
		}),
	() => ({ constructor: "c", valueOf: 1 }),
);
edge(
	"missing key named constructor",
	(p) => p.object({ constructor: p.string() }),
	() => ({}),
);
edge(
	"integer keys keep numeric order",
	(p) => p.object({ b: p.any(), 2: p.any(), 1: p.any() }),
	() => ({ 1: "o", b: "b", 2: "t", 0: "z" }),
);
edge(
	"optional field present as undefined",
	(p) => p.object({ a: p.string().optional(), b: p.number() }),
	() => ({ a: undefined, b: 1 }),
);
edge(
	"optional field missing in the middle",
	(p) => p.object({ x: p.any(), a: p.string().optional(), b: p.number() }),
	() => ({ x: 1, b: 1, z: 3 }),
);
edge(
	"strict rejects before fields run",
	(p, l) => p.object({ a: foreign(l, "f", (value) => ({ value })) }).strict(),
	() => ({ a: 1, z: 1 }),
);
edge(
	"strict with a non-enumerable unknown",
	(p) => p.object({ a: p.any() }).strict(),
	() => Object.defineProperty({ a: 1 }, "h", { value: 1 }),
);
edge("frozen input", P, () => Object.freeze({ a: "x", b: 1 }));
edge("cycle through an unknown key", P, () => {
	const o = { a: "x", b: 1 };
	o.self = o;
	return o;
});
edge(
	"shared child in two fields",
	(p) => p.object({ l: P(p), r: P(p) }),
	() => {
		const c = { a: "x", b: 1 };
		return { l: c, r: c };
	},
);
edge(
	"-0 and 0",
	(p) => p.tuple(p.number(), p.literal(0), p.enum([0])),
	() => [-0, -0, -0],
);
edge(
	"NaN in an enum",
	(p) => p.enum([NaN]),
	() => NaN,
);
edge(
	"boxed string",
	(p) => p.string(),
	() => new String("a"),
);
edge(
	"symbol where a string goes",
	(p) => p.string(),
	() => Symbol("x"),
);
edge(
	"trim then length",
	(p) => p.string().trim().min(2),
	() => " a ",
);
edge(
	"trim inside a union",
	(p) => p.union(p.string().max(2), p.string().trim()),
	() => " ab ",
);
edge(
	"a union whose output an earlier branch extends",
	(p) =>
		p.union(
			p.object({ t: p.string().max(2), e: p.string().default("q") }),
			p.object({ t: p.string().trim() }),
		),
	() => ({ t: " ab " }),
);
edge(
	"a union whose copy an earlier branch accepts",
	(p) => p.union(p.record(p.any()), p.object({ x: p.number() })),
	() => new Point(),
);
edge(
	"a union of objects",
	(p) =>
		p.array(
			p.union(
				p.object({ k: p.literal("a"), v: p.string() }),
				p.object({ k: p.literal("b"), v: p.number() }),
			),
		),
	() => [
		{ k: "a", v: "s" },
		{ k: "b", v: 2 },
	],
);
edge(
	"every union branch rejects",
	(p) => p.union(p.string(), p.object({ a: p.object({ b: p.number() }) })),
	() => ({ a: { b: "x" } }),
);
edge(
	"global regex keeps the caller's lastIndex",
	(p) => p.array(p.string().pattern(/a/g)),
	() => ["a", "a", "ba"],
);
edge(
	"sticky regex stays anchored",
	(p) => p.array(p.string().pattern(/a/y)),
	() => ["a", "ba"],
);
edge(
	"regex whose source needs flags v",
	(p) => p.string().pattern(/^\p{Emoji}$/v),
	() => "😀",
);
edge(
	"default its own schema rejects",
	(p) => p.string().min(3).default("a"),
	() => undefined,
);
edge(
	"nested default its schema rejects",
	(p) => p.object({ a: p.string().min(3).default("a") }),
	() => ({}),
);
edge(
	"default its schema changes",
	(p) => p.object({ a: p.string().trim().default(" a ") }),
	() => ({}),
);
edge(
	"default factory call count",
	(p, l) => {
		let n = 0;
		return p.object({
			a: p.number().default(() => {
				l.push("d");
				return ++n;
			}),
		});
	},
	() => ({}),
);
edge(
	"default factory order across rows",
	(p, l) => {
		let n = 0;
		const d = () => {
			l.push("d");
			return ++n;
		};
		return p.array(
			p.object({ a: p.number().default(d), b: p.number().default(d) }),
		);
	},
	() => [{}, {}, {}],
);
edge(
	"default factory gives undefined, then a value",
	(p, l) => {
		let n = 0;
		return p.object({
			a: p
				.number()
				.optional()
				.default(() => {
					l.push("d");
					return n++ ? 1 : undefined;
				}),
		});
	},
	() => ({}),
);
edge(
	"default object is copied",
	(p) =>
		p.object({ a: p.any().default({ d: new Date(1), l: withHole(1, 2) }) }),
	() => ({}),
);
edge(
	"default class instance is shared",
	(p) => p.object({ x: p.any().default(new Point()) }),
	() => ({}),
);
edge(
	"cyclic default",
	(p) => {
		const c = {};
		c.c = c;
		return p.object({ x: p.any().default(c) });
	},
	() => ({}),
);
edge(
	"default needing its own defaults",
	(p) => p.object({ o: p.object({ a: p.string().default("z") }).default({}) }),
	() => ({}),
);
edge(
	"callback default",
	(p) =>
		p.object({ f: p.function.unchecked().default(() => function made() {}) }),
	() => ({}),
);
edge(
	"callback default that is no function",
	(p) => p.object({ f: p.function.unchecked().default(() => 5) }),
	() => ({}),
);
edge(
	"foreign schema run count and order",
	(p, l) =>
		p.array(
			p.object({
				a: foreign(l, "a", (value) => ({ value })),
				b: foreign(l, "b", (value) => ({ value })),
			}),
		),
	() => [
		{ a: 1, b: 2 },
		{ a: 3, b: 4 },
	],
);
edge(
	"foreign schema that changes its own output",
	(p, l) => p.object({ a: foreign(l, "g", (v) => ({ value: v + 1 })) }),
	() => ({ a: 1 }),
);
edge(
	"foreign schema that rejects its own output",
	(p, l) =>
		p.object({
			a: foreign(l, "g", (v) =>
				typeof v === "string" ? { value: 1 } : { issues: [{ message: "str" }] },
			),
		}),
	() => ({ a: "x" }),
);
edge(
	"foreign schema that copies",
	(p, l) => p.object({ a: foreign(l, "c", (v) => ({ value: { ...v } })) }),
	() => ({ a: { q: [1] } }),
);
edge(
	"foreign schema that mutates its input",
	(p, l) =>
		p.object({
			a: foreign(l, "m", (v) => {
				v.n = (v.n ?? 0) + 1;
				return { value: v };
			}),
		}),
	() => ({ a: {} }),
);
edge(
	"foreign schema that throws",
	(p, l) =>
		p.object({
			a: foreign(l, "t", () => {
				throw new RangeError("own");
			}),
		}),
	() => ({ a: 1 }),
);
edge(
	"foreign async schema, nested",
	(p, l) => p.object({ a: foreign(l, "as", async (value) => ({ value })) }),
	() => ({ a: 1 }),
);
edge(
	"foreign async schema, root",
	(_, l) => foreign(l, "as", async (value) => ({ value })),
	() => 1,
);
edge(
	"foreign issues with odd paths",
	(p, l) =>
		p.object({
			a: foreign(l, "p", () => ({
				issues: [
					{
						message: "m1",
						path: [{ key: "k" }, 0, Symbol("s")],
						code: "c",
						input: 1,
					},
					{ message: "m2" },
				],
			})),
		}),
	() => ({ a: 1 }),
);
edge(
	"foreign empty issues",
	(p, l) => p.object({ a: foreign(l, "e", () => ({ issues: [] })) }),
	() => ({ a: 1 }),
);
edge(
	"foreign schema gives undefined for a missing key",
	(p, l) => p.object({ a: foreign(l, "u", () => ({ value: undefined })) }),
	() => ({}),
);
edge(
	"Object.prototype pollution: setter",
	(p) => p.object({ polluted: p.any() }),
	() => ({ polluted: 1 }),
);
edge(
	"deep nesting",
	(p) => {
		let s = p.number();
		for (let i = 0; i < 400; i++) s = p.object({ n: s });
		return s;
	},
	() => {
		let v = 1;
		for (let i = 0; i < 400; i++) v = { n: v };
		return v;
	},
);
edge(
	"deep failure path",
	(p) => {
		let s = p.number();
		for (let i = 0; i < 30; i++) s = i % 2 ? p.array(s) : p.record(s);
		return s;
	},
	() => {
		let v = "x";
		for (let i = 0; i < 30; i++) v = i % 2 ? [v] : { k: v };
		return v;
	},
);
edge(
	"tuple of the wrong length",
	(p) => p.tuple(p.any(), p.any()),
	() => [1],
);
edge(
	"tuple given a Date",
	(p) => p.tuple(),
	() => new Date(0),
);
edge(
	"invalid Date",
	(p) => p.array(p.date()),
	() => [new Date(0), new Date(NaN)],
);
edge(
	"Date with a shadowed getTime",
	(p) => p.date().min(new Date(10)),
	() => Object.assign(new Date(5), { getTime: () => 50 }),
);
edge(
	"Date from another window",
	(p) => p.date(),
	() => alien("new Date(5)"),
);
edge(
	"checked function and promise fields",
	(p) =>
		p.object({
			f: p.function({ args: [p.string()] }),
			q: p.promise(p.string()),
		}),
	() => ({ f: function f() {}, q: Promise.resolve("a") }),
);
edge(
	"null under nullable, default and required",
	(p) => p.array(p.union(p.string().nullable(), p.number())),
	() => [null, 1, undefined],
);

export { edges };
