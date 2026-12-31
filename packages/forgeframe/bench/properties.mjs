// node properties.mjs <build dir> <baseline> <contender> <from> <to>: differential property run, one JSON line.
import { edges, randomCase } from "./cases.mjs";
import { describe, indexGraph } from "./describe.mjs";

const [dir, baseName, name, from, to] = process.argv.slice(2);
process.on("unhandledRejection", () => {});
const base = await import(`${dir}/${baseName}/lib.mjs`),
	lib = await import(`${dir}/${name}/lib.mjs`);
const pollute = (c, f) => {
	if (!c.name.includes("pollution: setter")) return f();
	Object.defineProperty(Object.prototype, "polluted", {
		configurable: true,
		get: () => "p",
		set() {
			throw new Error("setter ran");
		},
	});
	try {
		return f();
	} finally {
		delete Object.prototype.polluted;
	}
};
const OPS = {
	validate: (_, { schema, value }) => schema["~standard"].validate(value),
	normalize: (m, { schema, value }) => m.normalizeValue(schema, value, "p"),
	unchanged: (m, { schema, value }) => m.validateUnchanged(schema, value, "p"),
	recheck: (m, { schema, value, mutate }) => {
		const out = m.normalizeValue(schema, value, "p");
		mutate(out);
		return m.validateUnchanged(schema, out, "p");
	},
};
function outcome(m, c, op) {
	const made = c.make(m.prop);
	const ids = indexGraph(made.value);
	const before = describe(made.value);
	let result;
	try {
		const out = OPS[op](m, made);
		if (typeof out?.catch === "function") out.catch(() => {});
		result = `ok ${describe(out, ids)}`;
	} catch (e) {
		result = `throw ${e?.name}|${e?.code}|${e?.message}`;
	}
	const touched = describe(made.value) !== before;
	return `${result}\nlog ${made.log.join(",")}\ninput ${touched ? describe(made.value) : "untouched"}`;
}
const stats = {
	name,
	random: 0,
	randomFail: 0,
	edge: 0,
	edgeFail: 0,
	accepted: 0,
	rejected: 0,
	invariantFail: 0,
};
const failures = [];
function check(c, kind) {
	let bad = false;
	for (const op of Object.keys(OPS)) {
		const want = pollute(c, () => outcome(base, c, op)),
			got = pollute(c, () => outcome(lib, c, op));
		if (op === "normalize")
			want.startsWith("ok") ? stats.accepted++ : stats.rejected++;
		if (want !== got) {
			bad = true;
			failures.push({
				case: c.name,
				op,
				want: want.slice(0, 400),
				got: got.slice(0, 400),
			});
		}
	}
	stats[kind]++;
	if (bad) stats[`${kind}Fail`]++;
	// Oracle-free: an accepted output is accepted unchanged again, and is a fresh copy of what it was made from.
	if (kind === "random") {
		const made = c.make(lib.prop);
		let out;
		try {
			out = lib.normalizeValue(made.schema, made.value, "p");
		} catch {
			return;
		}
		if (
			!made.log.length &&
			lib.validateUnchanged(made.schema, out, "p").status !== "unchanged"
		) {
			stats.invariantFail++;
			failures.push({ case: c.name, op: "idempotent" });
		}
	}
}
if (+from === 0) for (const e of edges) check(e, "edge");
for (let s = +from; s < +to; s++) check(randomCase(s), "random");
console.log(JSON.stringify({ stats, failures: failures.slice(0, 12) }));
