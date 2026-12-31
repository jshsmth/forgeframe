// What two versions of the wire codec do with one case, as text that can be compared.
import { describe, indexGraph } from "./describe.mjs";
import { rng } from "./rng.mjs";
import { patched, schemaFor, wireValue } from "./wire-cases.mjs";

const safely = (read) => {
	try {
		return read();
	} catch (error) {
		return `unreadable: ${error}`;
	}
};
const failure = (error) => {
	const parts = [];
	for (let e = error, depth = 0; depth < 4 && e !== undefined; depth++) {
		if (typeof e !== "object" || e === null) {
			parts.push(`${typeof e} ${String(e)}`);
			break;
		}
		parts.push(`${e.name} ${e.code}: ${e.message}`);
		e = e.cause;
	}
	return `throws ${parts.join(" <- ") || "undefined"}`;
};
const attempt = (run) => {
	try {
		return run();
	} catch (error) {
		return failure(error);
	}
};
const message = (data, more) => ({
	id: "m1",
	type: "request",
	name: "update",
	data,
	source: { uid: "u", domain: "https://a.example" },
	...more,
});
/** Numbers a schema's call checks by position, so two versions' can be compared. */
const checksOf = (schema) => {
	const found = new Map();
	const visit = (s) => {
		if (!s || typeof s !== "object") return;
		if (s._functionChecks && !found.has(s._functionChecks))
			found.set(s._functionChecks, `checks${found.size}`);
		if (s._item) visit(s._item);
		for (const field of Object.values(s._fields ?? {})) visit(field);
	};
	visit(schema);
	return (checks) => (checks ? (found.get(checks) ?? "unknown checks") : "-");
};
/** Registers functions like a bridge, and reports each: which, when, with which checks. */
const registry = (lib, made, failAt = Number.POSITIVE_INFINITY) => {
	const named = checksOf(made.schema);
	const known = safely(() => indexGraph(made.value));
	const seen = new Map();
	made.log.length = 0;
	const encode = (fn, checks) => {
		if (!seen.has(fn)) seen.set(fn, `f${seen.size}`);
		const id = seen.get(fn);
		made.log.push(`register ${id} ${known.get?.(fn) ?? ""} ${named(checks)}`);
		if (made.log.filter((line) => line.startsWith("register")).length >= failAt)
			throw new lib.ForgeFrameError("CAPACITY", "too many functions");
		return lib.createFunctionRef(id, fn);
	};
	return { encode, seen };
};
/** Sends one value and says what crossed, or which error, and what user code ran. */
const send = (lib, c, { admit = false, failAt, twice = false } = {}) => {
	const made = c.make(lib.prop);
	const { encode, seen } = registry(lib, made, failAt);
	let text;
	const path = ["p"];
	const outcome = patched(c.patch, made.log, () =>
		attempt(() => {
			if (admit) lib.assertAdmissible(made.value, ["p"]);
			made.log.push("-- encode");
			const encoded = lib.encodeForWire(made.value, encode, made.schema, path);
			made.log.push("-- stringify");
			const props = { q: 1 };
			if (encoded !== undefined) props.p = encoded;
			text = lib.serializeMessage(message({ props }));
			if (twice && lib.serializeMessage(message({ props })) !== text)
				return "a second message differs";
			return text;
		}),
	);
	const ran = made.log.join("; ");
	return {
		report: `${outcome}\n path: ${path}\n ran: ${ran}\n after: ${safely(() => describe(made.value))}`,
		text,
		functions: seen.size,
		made,
	};
};
const admit = (lib, c) => {
	const made = c.make(lib.prop);
	const path = ["p"];
	const outcome = patched(c.patch, made.log, () =>
		attempt(() => {
			lib.assertAdmissible(made.value, path);
			return `admitted at ${path}`;
		}),
	);
	return `${outcome}\n ran: ${made.log.join("; ")}`;
};
/** The check that runs before a commit: first bad prop wins, in definition order. */
const admitProps = (lib, c) => {
	const made = c.make(lib.prop);
	const { prop } = lib;
	const definitions = {
		first: prop.any(),
		hidden: { schema: prop.any(), sendToHost: false },
		v: prop.any(),
		last: prop.any(),
	};
	const props = {
		last: Number.NaN,
		v: made.value,
		hidden: Symbol("h"),
		first: 1,
	};
	const outcome = attempt(() =>
		Object.keys(
			lib.getPropsForHost(props, definitions, {
				hostOrigin: "https://b.example",
				sameOrigin: false,
			}),
		).join(),
	);
	return `${outcome}\n ran: ${made.log.join("; ")}`;
};
const call = (lib, c) => {
	const made = c.make(lib.prop);
	const { encode } = registry(lib, made);
	const outcome = patched(c.patch, made.log, () =>
		attempt(() => {
			const args = lib.encodeArguments(
				[
					undefined,
					made.value,
					{ toJSON() {} },
					made.value,
					undefined,
					{ toJSON() {} },
				],
				encode,
				[undefined, made.schema],
			);
			made.log.push(`-- ${args.length} args`);
			return lib.serializeMessage(message({ id: "f", args }));
		}),
	);
	return `${outcome}\n ran: ${made.log.join("; ")}`;
};
/** Decodes parsed data twice and reports the copy, the input and each function. */
const decode = (lib, data, { schema, log, patch = "none", args = false }) => {
	const named = checksOf(schema);
	const input = safely(() => describe(data));
	const ids = safely(() => indexGraph(data));
	const path = ["p"];
	const read = () => {
		const calls = [];
		const wrap = (ref, checks) => {
			calls.push(`${ref.id} ${ref.name} ${named(checks)}`);
			return Object.defineProperty(async () => {}, "name", {
				value: `wrap ${ref.id}`,
			});
		};
		let copy;
		log.length = 0;
		const outcome = patched(patch, log, () =>
			attempt(() => {
				copy = args
					? lib.decodeArguments(data, wrap, [schema, schema])
					: lib.decodeFromWire(data, wrap, schema, path);
			}),
		);
		const ran = log.join("; ");
		return `${outcome ?? describe(copy, ids)}\n path: ${path}\n calls: ${calls.join("; ")}\n ran: ${ran}`;
	};
	const first = read();
	if (safely(() => describe(data)) !== input) return `${first}\n input changed`;
	return read() === first ? first : `${first}\n second decode differs`;
};

/** A bridge with a stub messenger. IDs are random, so they are numbered as they appear. */
const bridgeOf = (lib) => {
	const handlers = {};
	const bridge = new lib.FunctionBridge(
		{
			on: (name, handler) => {
				handlers[name] = handler;
			},
			send: () => Promise.resolve(),
			rejectPending() {},
		},
		() => true,
		"call",
	);
	const names = new Map();
	const number = (text) =>
		String(text).replace(/"id":"([^"]+)"/g, (_, id) => {
			if (!names.has(id)) names.set(id, `id${names.size}`);
			return `"id":"${names.get(id)}"`;
		});
	const invoke = async (id) => {
		try {
			// A result with a then() of its own can stay pending for ever.
			const pending = new Promise((resolve) => {
				if ("setImmediate" in globalThis) setImmediate(resolve, "pending");
				else setTimeout(resolve, 5, "pending");
			});
			const result = await Promise.race([
				handlers.call({ id, args: [] }, { window: 1, domain: "d" }),
				pending,
			]);
			return { result };
		} catch (error) {
			return { error };
		}
	};
	const alive = async () => {
		const states = [];
		for (const [id, name] of names) {
			const { error } = await invoke(id);
			states.push(`${name}${error?.code === "CLOSED" ? " gone" : ""}`);
		}
		return states.join();
	};
	return { bridge, number, invoke, alive };
};
/** Batches of updates: which registrations survive a good and a failed one. */
const batches = async (lib, c) => {
	const { bridge, number, alive } = bridgeOf(lib);
	const lines = [];
	const kept = c.make(lib.prop);
	const other = c.make(lib.prop);
	const batch = async (value, schema, mode, keep) => {
		bridge.startBatch(mode);
		const outcome = attempt(() => {
			const text = number(
				lib.serializeMessage(
					message(lib.serializeFunctions(value, bridge, schema, ["p"])),
				),
			);
			bridge.finishBatch(keep);
			return text;
		});
		if (outcome.startsWith("throws")) bridge.abortBatch();
		lines.push(outcome, await alive());
	};
	await batch(kept.value, kept.schema);
	await batch([other.value, Number.NaN], other.schema);
	await batch(kept.value, kept.schema, "append", true);
	await batch([kept.value, other.value], undefined, "replace", true);
	await batch([() => {}], undefined);
	return lines.join("\n");
};
/** The result of a call: its functions roll back when it cannot be encoded. */
const result = async (lib, c) => {
	const { bridge, number, invoke, alive } = bridgeOf(lib);
	const made = c.make(lib.prop);
	const { id } = bridge.serialize(() => made.value);
	const { result: encoded, error } = await invoke(id);
	const outcome = error
		? failure(error)
		: number(attempt(() => lib.serializeMessage(message(encoded))));
	return `${outcome}\n ${await alive()}\n ran: ${made.log.join("; ")}`;
};

/** Markers that arrive as something else, and raw JSON that a value cannot keep. */
const CHANGES_ON_RETURN =
	/"(?:error|function|promise|record|regexp|toJSON)"|\de\d{3}|\\u0061/;

/**
 * Compares two versions of the library, given as objects with the codec's
 * exports. Collects the differences in `failures`.
 */
export function createChecker(base, next, { firstOnly = false } = {}) {
	const stats = {
		random: 0,
		randomFail: 0,
		edge: 0,
		edgeFail: 0,
		accepted: 0,
		rejected: 0,
		invariantFail: 0,
	};
	const failures = [];
	const same = (name, op, a, b) => {
		if (a === b) return true;
		failures.push({
			case: name,
			op,
			base: a.slice(0, 1200),
			next: b.slice(0, 1200),
		});
		if (firstOnly) throw new Error(`differs: ${name}`);
		return false;
	};
	async function check(c, kind) {
		stats[kind]++;
		let equal = true;
		const compare = (op, a, b) => {
			if (equal) equal = same(c.name, op, a, b);
		};
		const sent = send(base, c, { admit: true, twice: c.bridged });
		const nextSent = send(next, c, { admit: true, twice: c.bridged });
		stats[sent.text === undefined ? "rejected" : "accepted"]++;
		compare("send", sent.report, nextSent.report);
		compare("admit", admit(base, c), admit(next, c));
		compare("encode", send(base, c).report, send(next, c).report);
		if (sent.functions > 0)
			for (const failAt of [1, sent.functions])
				compare(
					`registration ${failAt} fails`,
					send(base, c, { failAt }).report,
					send(next, c, { failAt }).report,
				);
		if (sent.text !== undefined) {
			// Each version reads what the other wrote, so both directions are covered.
			const parse = (lib, text) =>
				safely(() => lib.deserializeMessage(text, "u").data.props.p);
			compare(
				"decode",
				decode(base, parse(base, nextSent.text ?? sent.text), {
					...sent.made,
					patch: c.patch,
				}),
				decode(next, parse(next, sent.text), {
					...nextSent.made,
					patch: c.patch,
				}),
			);
			// Without the baseline: plain data that is read and sent again is the same text.
			if (
				kind === "random" &&
				c.patch === "none" &&
				!CHANGES_ON_RETURN.test(sent.text)
			) {
				const again = attempt(() => {
					const p = next.encodeForWire(
						next.decodeFromWire(parse(next, sent.text), () => {}),
					);
					return next.serializeMessage(message({ props: { q: 1, p } }));
				});
				const numbers = (text) =>
					text.replace(/-?\d[\d.e+-]*/g, (n) => `${Number(n)}`);
				if (numbers(again) !== numbers(sent.text)) {
					stats.invariantFail++;
					failures.push({
						case: c.name,
						op: "round trip",
						base: sent.text,
						next: again,
					});
				}
			}
		}
		if (c.bridged) compare("call", call(base, c), call(next, c));
		// The reference of the unit tests has the codec only.
		if (c.bridged && c.patch === "none" && "FunctionBridge" in base) {
			compare("admit props", admitProps(base, c), admitProps(next, c));
			compare("result", await result(base, c), await result(next, c));
			if (sent.functions > 0)
				compare("batches", await batches(base, c), await batches(next, c));
		}
		if (!equal) stats[`${kind}Fail`]++;
	}

	/** Data no ForgeFrame sender writes, and messages whose data is not encoded. */
	function checkMessage(seed, kind) {
		stats[kind]++;
		const r = rng(seed ^ 0x5bd1e995);
		const data = JSON.stringify(wireValue(seed));
		const schemaSeed = r.int(2 ** 31);
		const schema = (lib, log) =>
			schemaFor(rng(schemaSeed), lib.prop, JSON.parse(data), log);
		const args = r.chance(0.3);
		const checked = r.chance(0.5);
		const run = (lib) => {
			const parsed = JSON.parse(data);
			const text = attempt(() =>
				lib.serializeMessage(
					message(parsed, { error: { message: data, code: "X" } }),
				),
			);
			const log = [];
			const decoded = decode(lib, args ? [parsed, parsed] : parsed, {
				schema: checked ? schema(lib, log) : undefined,
				log,
				args,
			});
			return `${decoded}\n${text}`;
		};
		if (!same(`message ${seed} ${data}`, "decode", run(base), run(next)))
			stats[`${kind}Fail`]++;
	}
	return { stats, failures, check, checkMessage };
}
