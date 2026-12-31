// node --expose-gc --max-semi-space-size=256 wire-workloads.mjs <build dir> <label> <latency|memory>: fixed data, order and iteration counts, one JSON line.
import { rng } from "./rng.mjs";
import { edgeCases, openRealm } from "./wire-cases.mjs";

const [dir, label, mode] = process.argv.slice(2);
const m = await import(`${dir}/${label}/lib.mjs`);
const { prop } = m;
const r = rng(42);
const DAY = 86_400_000;
const source = { uid: "u", domain: "https://a.example" };

const rows = Array.from({ length: 2000 }, (_, i) => ({
	id: i,
	name: `row ${i}`,
	tags: ["a", "b"],
	pos: { x: i, y: 2 },
	at: new Date(1_700_000_000_000 + i * DAY + r.int(DAY)),
}));
const rowsSchema = prop.array(
	prop.object({
		id: prop.number(),
		name: prop.string(),
		tags: prop.array(prop.string()),
		pos: prop.object({ x: prop.number(), y: prop.number() }),
		at: prop.date(),
	}),
);
const small = {
	email: "a@b.co",
	amount: 5,
	currency: "USD",
	theme: { color: "red", dark: true },
	onPay() {},
	expires: new Date(1_700_000_000_000),
};
const smallSchemas = {
	theme: prop.object({ color: prop.string(), dark: prop.boolean() }),
	onPay: prop.function({ args: [prop.string()] }),
};
const words = ["alpha", "beta", 'say "hi"', "line\nbreak", "größe", "delta"];
const strings = Array.from(
	{ length: 20_000 },
	(_, i) => `${r.pick(words)} ${i}`,
);
const numbers = Array.from({ length: 50_000 }, () =>
	r.chance(0.5) ? r.int(1e6) : r.next(),
);
const grow = (depth) =>
	depth === 0
		? { leaf: "x", n: r.int(100) }
		: { a: grow(depth - 1), b: grow(depth - 1), list: [depth, "s"] };
const tree = grow(10);
const chain = Array.from({ length: 400 }).reduce(
	(child, _, i) => ({ child, i }),
	{},
);
const deep = { tree, chain };
const callbacks = Array.from({ length: 400 }, (_, id) => ({
	id,
	label: `item ${id}`,
	onSelect() {},
}));
const callbacksSchema = prop.array(
	prop.object({
		id: prop.number(),
		label: prop.string(),
		onSelect: prop.function({ args: [prop.number()] }),
	}),
);
const bad = [...rows.slice(0, -1), { ...rows[1999], at: new Map() }];
const args = [
	{ id: 7, items: ["a", "b"], at: new Date(1_700_000_000_000) },
	undefined,
	"note",
	() => {},
];
const argSchemas = [
	prop.object({
		id: prop.number(),
		items: prop.array(prop.string()),
		at: prop.date(),
	}),
	prop.any(),
	prop.string(),
	prop.function({ args: [] }),
];

let ids = 0;
const known = new Map();
/** Registers like a bridge: one lookup, and an ID that a retained function keeps. */
const register = (fn) => {
	let id = known.get(fn);
	if (!id) {
		id = `id${ids++}`;
		known.set(fn, id);
	}
	return m.createFunctionRef(id, fn);
};
const wrap = (ref) => Object.assign(() => ref, { id: ref.id });
/** Whether a text reached the point where a page would post it, as one flat string. */
let sink = 0;
const post = (text) => {
	sink += text.charCodeAt(text.length - 1) + Buffer.byteLength(text, "latin1");
	return text;
};
const stringify = (data) =>
	post(
		m.serializeMessage({
			id: "1",
			type: "request",
			name: "props",
			data,
			source,
		}),
	);
/** The sender's part of an update: check, encode, stringify. */
const send = (props, schemas = {}) => {
	for (const key of Object.keys(props)) m.assertAdmissible(props[key], [key]);
	const encoded = {};
	for (const key of Object.keys(props)) {
		const value = m.encodeForWire(props[key], register, schemas[key], [key]);
		if (value !== undefined) encoded[key] = value;
	}
	return stringify(encoded);
};
const parse = (text) => m.deserializeMessage(text, "u").data;
const read = (data, schemas = {}) => {
	const props = {};
	for (const key of Object.keys(data))
		props[key] = m.decodeFromWire(data[key], wrap, schemas[key], [key]);
	return props;
};
const times = (k, f) => () => {
	for (let i = 0; i < k; i++) f();
};
const sent = (props) => parse(send(props));
const rowsData = sent({ rows });
const smallData = sent(small);
const stringsData = sent({ strings });
const numbersData = sent({ numbers });
const deepData = sent({ deep });
const callbacksData = sent({ callbacks });

const WORK = {
	// name: [operation, latency samples]
	"send 2000 rows": [() => send({ rows }), 60],
	"send 2000 rows, schema": [() => send({ rows }, { rows: rowsSchema }), 60],
	"check 2000 rows": [() => m.assertAdmissible(rows, ["rows"]), 60],
	"encode 2000 rows": [
		() => m.encodeForWire(rows, register, undefined, ["rows"]),
		60,
	],
	"decode 2000 rows": [() => read(rowsData), 60],
	"decode 2000 rows, schema": [() => read(rowsData, { rows: rowsSchema }), 60],
	"full update 2000 rows": [() => read(parse(send({ rows }))), 40],
	"rejected at the last row": [
		() => {
			try {
				send({ rows: bad });
			} catch {
				return;
			}
			throw new Error("accepted");
		},
		60,
	],
	"send small props x1000": [times(1000, () => send(small, smallSchemas)), 50],
	"decode small props x1000": [
		times(1000, () => read(smallData, smallSchemas)),
		50,
	],
	"send 20000 strings": [() => send({ strings }), 50],
	"decode 20000 strings": [() => read(stringsData), 50],
	"send 50000 numbers": [() => send({ numbers }), 40],
	"decode 50000 numbers": [() => read(numbersData), 50],
	"send deep objects": [() => send({ deep }), 50],
	"decode deep objects": [() => read(deepData), 50],
	"send 400 callbacks x10": [
		times(10, () => send({ callbacks }, { callbacks: callbacksSchema })),
		50,
	],
	"decode 400 callbacks x10": [
		times(10, () => read(callbacksData, { callbacks: callbacksSchema })),
		50,
	],
	"call and result x1000": [
		times(1000, () => {
			const call = stringify({
				id: "f",
				args: m.encodeArguments(args, register, argSchemas),
			});
			m.decodeArguments(parse(call).args, wrap, argSchemas);
			const result = stringify(
				m.encodeForWire(args[0], register, argSchemas[0], ["result"]),
			);
			m.decodeFromWire(parse(result), wrap, argSchemas[0], ["result"]);
		}),
		50,
	],
};

// A page sends many shapes of object, and the engine then drops what it assumed
// from the first one. So run every kind of value and every workload before timing any.
await openRealm();
let left = 6000;
for (const c of edgeCases()) {
	if (c.patch !== "none" || left-- === 0) break;
	try {
		const { value, schema } = c.make(prop);
		read(parse(send({ value }, { value: schema })), { value: schema });
	} catch {}
}
for (let i = 0; i < 12; i++) for (const [op] of Object.values(WORK)) op();

const out = {};
for (const [name, [op, samples]] of Object.entries(WORK)) {
	for (let i = 0; i < samples / 2; i++) op(); // warm up
	if (mode === "latency") {
		const s = [];
		for (let i = 0; i < samples; i++) {
			const t = process.hrtime.bigint();
			op();
			s.push(Number(process.hrtime.bigint() - t) / 1e6);
		}
		s.sort((a, b) => a - b);
		out[name] = { p50: s[samples >> 1], p95: s[Math.floor(samples * 0.95)] };
	} else {
		const s = [];
		for (let i = 0; i < 9; i++) {
			gc();
			const a = process.memoryUsage().heapUsed;
			op();
			s.push(process.memoryUsage().heapUsed - a);
		}
		s.sort((a, b) => a - b);
		out[name] = { bytes: s[4] };
	}
}
if (sink === 0) throw new Error("nothing was sent");
console.log(JSON.stringify(out));
