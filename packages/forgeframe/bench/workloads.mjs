// node --expose-gc --max-semi-space-size=256 workloads.mjs <build dir> <label> <latency|memory>: fixed data, order and iteration counts, one JSON line.
import { z } from "zod";
import { rng } from "./rng.mjs";

const [dir, label, mode] = process.argv.slice(2);
const m = await import(`${dir}/${label}/lib.mjs`);
const { prop } = m;
const r = rng(42);
const words = ["alpha", "beta", "gamma", "delta"];
const rows = Array.from({ length: 2000 }, (_, i) => ({
	id: i,
	name: `row ${i}`,
	tags: ["a", "b"],
	pos: { x: i, y: 2 },
	ok: true,
}));
const row = prop.object({
	id: prop.number(),
	name: prop.string(),
	tags: prop.array(prop.string()),
	pos: prop.object({ x: prop.number(), y: prop.number() }),
	ok: prop.boolean(),
});
const rowDefs = { rows: prop.array(row), title: prop.string() };
const rowProps = { rows, title: "x" };
const rowOut = m.normalizeProps(rowProps, rowDefs);
const rich = prop.object({
	sku: prop
		.string()
		.trim()
		.min(2)
		.pattern(/^[a-z]+-\d+$/),
	qty: prop.number().int().min(1),
	note: prop.string().optional(),
	currency: prop.enum(["USD", "EUR", "GBP"]),
	kind: prop.union(
		prop.object({ type: prop.literal("card"), last4: prop.string().length(4) }),
		prop.object({ type: prop.literal("bank"), iban: prop.string() }),
	),
	at: prop.date(),
	meta: prop.record(prop.string()),
	labels: prop.array(prop.string()).default([]),
	gift: prop.boolean().default(false),
});
const richRows = Array.from({ length: 1000 }, (_, i) => ({
	sku: ` ${r.pick(words)}-${i} `,
	qty: 1 + r.int(9),
	...(r.chance(0.5) && { note: "n" }),
	currency: r.pick(["USD", "EUR", "GBP"]),
	kind: r.chance(0.5)
		? { type: "card", last4: "4242" }
		: { type: "bank", iban: "DE00" },
	at: new Date(r.int(1e9)),
	meta: { a: "1", b: "2" },
	...(r.chance(0.5) && { labels: ["x"] }),
	...(r.chance(0.5) && { gift: true }),
}));
const richDefs = { rows: prop.array(rich) },
	richProps = { rows: richRows };
const smallDefs = {
	email: prop.string().email(),
	amount: prop.number().positive(),
	currency: prop.enum(["USD", "EUR"]),
	theme: prop.object({ color: prop.string(), dark: prop.boolean() }).optional(),
	onPay: prop.function.unchecked(),
	locale: prop.string().default("en"),
};
const smallProps = {
	email: "a@b.co",
	amount: 5,
	currency: "USD",
	theme: { color: "red", dark: true },
	onPay() {},
};
const zodDefs = {
		rows: z.array(
			z.object({
				id: z.number(),
				name: z.string(),
				pos: z.object({ x: z.number(), y: z.number() }),
			}),
		),
	},
	zodProps = {
		rows: rows.slice(0, 500).map(({ id, name, pos }) => ({ id, name, pos })),
	};
const badProps = {
	rows: [...rows.slice(0, -1), { ...rows[1999], ok: "no" }],
	title: "x",
};
const pipeline = new m.ConsumerPropsPipeline(
	{ tag: "t", props: rowDefs },
	rowProps,
);
const all = new Set(["rows", "title"]);
let n = 0;
const times = (k, f) => () => {
	for (let i = 0; i < k; i++) f();
};
const WORK = {
	// name: [operation, latency samples]
	"normalize 2000 nested rows": [() => m.normalizeProps(rowProps, rowDefs), 60],
	"normalize 1000 rich rows": [() => m.normalizeProps(richProps, richDefs), 60],
	"normalize small props x1000": [
		times(1000, () => m.normalizeProps(smallProps, smallDefs)),
		100,
	],
	"recheck 2000 rows (output)": [
		() => m.validateNormalizedProps(rowOut, rowDefs),
		60,
	],
	"recheck 2000 rows (input)": [
		() => m.revalidatePropInputs(rowProps, rowDefs, all),
		60,
	],
	"update title beside 2000 rows": [
		() => pipeline.buildCandidate({ title: `t${n++}` }),
		50,
	],
	"reject at the last of 2000": [
		() => {
			try {
				m.normalizeProps(badProps, rowDefs);
			} catch {
				return;
			}
			throw new Error("accepted");
		},
		60,
	],
	"zod schema, 500 rows": [() => m.normalizeProps(zodProps, zodDefs), 80],
};
const out = {};
for (const [name, [op, samples]] of Object.entries(WORK)) {
	for (let i = 0; i < samples * 1.5; i++) op(); // warm up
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
console.log(JSON.stringify(out));
