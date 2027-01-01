/**
 * The shortcuts of `prop.*` schemas against the general route.
 *
 * A schema of another library is always validated twice and its outputs
 * compared. The same `prop.*` schema behind a plain Standard Schema object
 * takes that route, so both must agree on every value.
 */
import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { normalizeValue, validateUnchanged } from "@/props/normalize";
import { type PropSchema, prop } from "@/props/prop";
import type { StandardSchemaV1 } from "@/props/schema";

type AnySchema = PropSchema<unknown, unknown>;

const asForeign = (schema: AnySchema): StandardSchemaV1 => ({
	"~standard": schema["~standard"],
});

/**
 * An outcome as text, with key order, prototypes, hidden keys and accessors.
 * Matchers take a value's own `constructor` field for its class.
 */
function outcomeOf(run: () => unknown): string {
	try {
		return inspect(run(), { depth: null, showHidden: true });
	} catch (error) {
		return `threw ${String(error)}`;
	}
}

/** Runs both routes on their own values, because a getter can keep state. */
function expectSameOutcome(schema: AnySchema, createValue: () => unknown) {
	for (const run of [normalizeValue, validateUnchanged]) {
		const [direct, general] = [schema, asForeign(schema)].map((tested) =>
			outcomeOf(() => run(tested, createValue(), "p")),
		);
		expect(direct).toBe(general);
	}
}

/** Mulberry32, so that a failing seed can be run again. */
function createRandom(seed: number) {
	let state = seed;
	const next = () => {
		state = (state + 0x6d2b79f5) | 0;
		let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
		mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
		return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
	};
	const pick = <T>(options: readonly T[]): T =>
		options[Math.floor(next() * options.length)] as T;
	return { chance: (share: number) => next() < share, pick };
}
type Random = ReturnType<typeof createRandom>;

const FIELDS = ["a", "b", "7", "toJSON", "__proto__", "constructor"];
const SCALARS = ["a", " a ", "abc", "", 0, -0, 1, 2.5, Number.NaN, true, null];

function randomSchema(random: Random, depth: number): AnySchema {
	const nested = () => randomSchema(random, depth - 1);
	const shape = () =>
		Object.fromEntries(
			FIELDS.filter(() => random.chance(0.4)).map((key) => [key, nested()]),
		);
	const leaves: (() => AnySchema)[] = [
		() => prop.string(),
		() => prop.string().trim().max(2),
		() => prop.string().pattern(/a/g),
		() => prop.number().int(),
		() => prop.boolean(),
		() => prop.any(),
		() => prop.literal("a"),
		() => prop.enum([1, "abc"]),
		() => asForeign(prop.string().trim()) as AnySchema,
	];
	const containers: (() => AnySchema)[] = [
		() => prop.array(nested()).max(3),
		() => prop.tuple(nested(), nested()),
		() => prop.object(shape()),
		() => prop.object(shape()).strict(),
		() => prop.record(nested()),
		() => prop.union(nested(), nested()),
	];
	let schema = random.pick(
		depth > 0 && random.chance(0.7) ? containers : leaves,
	)();
	if (!("optional" in schema)) return schema;
	if (random.chance(0.3)) schema = schema.optional();
	if (random.chance(0.2)) schema = schema.nullable();
	if (random.chance(0.2))
		schema = schema.default(random.pick(["a", " a ", 1, [], {}]));
	return schema;
}

/**
 * A union of objects that differ only in how they treat a text, so that an
 * earlier branch can accept, and change, the output of a later one.
 */
function randomSiblings(random: Random): AnySchema {
	const text = () =>
		random.pick<() => AnySchema>([
			() => prop.string(),
			() => prop.string().trim(),
			() => prop.string().trim().max(1),
			() => prop.string().max(2),
			() => prop.string().default(" q "),
			() => prop.literal("q"),
			() => prop.union(prop.literal("q"), prop.string().trim()),
		])();
	const branch = () => prop.object({ a: text(), b: text() });
	return prop.union(branch(), branch(), branch());
}

function randomValue(random: Random, depth: number): unknown {
	if (depth === 0 || random.chance(0.35))
		return random.pick([...SCALARS, undefined]);
	const nested = () => randomValue(random, depth - 1);
	if (random.chance(0.35))
		return random.chance(0.5) ? [nested()] : [nested(), nested()];
	const value = random.chance(0.1) ? Object.create(null) : {};
	for (const key of FIELDS) {
		if (random.chance(0.55)) continue;
		const entry = nested();
		Object.defineProperty(value, key, {
			configurable: true,
			enumerable: random.chance(0.95),
			...(random.chance(0.05)
				? { get: () => entry }
				: { value: entry, writable: true }),
		});
	}
	if (random.chance(0.05)) value[Symbol("hidden")] = 1;
	return value;
}

describe("prop.* shortcuts", () => {
	it("agree with the general route on seeded schemas and values", () => {
		for (let seed = 0; seed < 4000; seed++) {
			const depth = 1 + (seed % 3);
			const schema = randomSchema(createRandom(seed), depth);
			expectSameOutcome(schema, () =>
				randomValue(createRandom(seed + 1e6), depth),
			);
		}
	});

	it("agree with the general route on unions of similar branches", () => {
		for (let seed = 0; seed < 2000; seed++) {
			const random = createRandom(seed);
			const schema = randomSiblings(random);
			const text = () => random.pick(["q", " q ", "ab", " ab", undefined]);
			const value = { a: text(), b: text() };
			expectSameOutcome(schema, () => ({ ...value }));
		}
	});

	const point = prop.object({ x: prop.number(), y: prop.number().optional() });
	const proxy = <T extends object>(target: T, key: string, answer: unknown) =>
		new Proxy(target, {
			get: (object, name) =>
				name === key ? answer : Reflect.get(object, name),
		});
	it.each<[string, AnySchema, () => unknown]>([
		[
			"an object proxy that reads as invalid",
			point,
			() => proxy({ x: 1 }, "x", "no"),
		],
		[
			"an object proxy that reads as another value",
			point,
			() => proxy({ x: 1 }, "x", 2),
		],
		[
			"an array proxy that reads as invalid",
			prop.array(prop.number()),
			() => proxy([1, 2], "1", "no"),
		],
		[
			"a record proxy that reads as invalid",
			prop.record(prop.number()),
			() => proxy({ a: 1 }, "a", "no"),
		],
		[
			"an array with a field of its own",
			prop.array(prop.number()),
			() => Object.assign([1], { extra: 1 }),
		],
		[
			"an array with a hole",
			prop.array(prop.number().optional()),
			() => new Array(2),
		],
		[
			"an array with a getter",
			prop.array(prop.number()),
			() => Object.defineProperty([1], 0, { get: () => 1 }),
		],
		[
			"a class instance",
			point,
			() =>
				new (class {
					x = 1;
				})(),
		],
		["an empty class instance", prop.object({}), () => new (class Empty {})()],
		[
			"a missing field between others",
			prop.object({ a: prop.any(), b: prop.any().optional(), c: prop.any() }),
			() => ({ a: 1, c: 2 }),
		],
		[
			"a union whose output an earlier branch extends",
			prop.union(
				prop.object({ t: prop.string().max(2), e: prop.string().default("q") }),
				prop.object({ t: prop.string().trim() }),
			),
			() => ({ t: " ab " }),
		],
		[
			"a union whose output an earlier branch trims",
			prop.union(
				prop.object({ a: prop.string().trim(), b: prop.literal("q") }),
				prop.object({ a: prop.string(), b: prop.string().trim() }),
			),
			() => ({ a: " x ", b: " q " }),
		],
		[
			"a union of arrays whose output an earlier branch trims",
			prop.union(
				prop.array(
					prop.object({ a: prop.string().trim(), b: prop.literal("q") }),
				),
				prop.array(prop.object({ a: prop.string(), b: prop.string().trim() })),
			),
			() => [{ a: " x ", b: " q " }],
		],
		[
			"a union in a union",
			prop.union(prop.union(point, prop.string()), prop.tuple(prop.any())),
			() => [1],
		],
		[
			"a default that its schema rejects",
			prop.object({ a: prop.string().min(3).default("a") }),
			() => ({}),
		],
		[
			"a default that its schema changes",
			prop.string().trim().default(" a "),
			() => undefined,
		],
		[
			"an undefined default of an optional callback",
			prop.function
				.unchecked()
				.optional()
				.default(() => undefined as never),
			() => undefined,
		],
	])("agree with the general route on %s", (_name, schema, createValue) => {
		expectSameOutcome(schema, createValue);
	});

	it("validates a value once when its output cannot change", () => {
		let reads = 0;
		const counted = {
			get x() {
				reads++;
				return 1;
			},
		};
		expect(normalizeValue(point, counted, "p")).toStrictEqual({ x: 1 });
		expect(reads).toBe(1);
	});

	it("still runs another library's nested schema twice", () => {
		let runs = 0;
		const counted = {
			"~standard": {
				version: 1,
				vendor: "test",
				validate: (value: unknown) => {
					runs++;
					return { value };
				},
			},
		} as unknown as AnySchema;
		normalizeValue(prop.object({ a: counted }), { a: 1 }, "p");
		expect(runs).toBe(2);
	});
});

describe("a prop.* schema whose validate was replaced", () => {
	type Validate = StandardSchemaV1["~standard"]["validate"];

	/** Replaces the function, as an app or a spy does. */
	function replaceValidate(
		schema: AnySchema,
		wrap: (original: Validate) => Validate,
	): void {
		const standard = schema["~standard"] as { validate: Validate };
		standard.validate = wrap(standard.validate);
	}

	/** Refuses "blocked", which `prop.string()` accepts. */
	const refuseBlocked = (original: Validate): Validate => {
		return (value) =>
			value === "blocked"
				? { issues: [{ message: "Blocked" }] }
				: original(value);
	};

	const positions: [
		string,
		(leaf: AnySchema) => AnySchema,
		(value: unknown) => unknown,
		string,
	][] = [
		["the prop itself", (leaf) => leaf, (value) => value, "p"],
		["an array", (leaf) => prop.array(leaf), (value) => [value], "p.0"],
		["a tuple", (leaf) => prop.tuple(leaf), (value) => [value], "p.0"],
		["an object", (leaf) => prop.object({ a: leaf }), (a) => ({ a }), "p.a"],
		["a record", (leaf) => prop.record(leaf), (a) => ({ a }), "p.a"],
		[
			"a union",
			(leaf) => prop.union(prop.number(), leaf),
			(value) => value,
			"p",
		],
		[
			"an object in an array",
			(leaf) => prop.array(prop.object({ a: leaf })),
			(a) => [{ a }],
			"p.0.a",
		],
	];

	describe.each(positions)("in %s", (_name, contain, wrap, path) => {
		it.each(["before", "after"])("refuses a value, replaced %s", (when) => {
			const leaf: AnySchema = prop.string();
			if (when === "before") replaceValidate(leaf, refuseBlocked);
			const schema = contain(leaf);
			if (when === "after") replaceValidate(leaf, refuseBlocked);

			expect(() => normalizeValue(schema, wrap("blocked"), "p")).toThrow(
				`${path}: Blocked`,
			);
			expect(validateUnchanged(schema, wrap("blocked"), "p")).toEqual({
				status: "rejected",
				issues: expect.stringContaining(`${path}: Blocked`),
			});
			expect(normalizeValue(schema, wrap("open"), "p")).toEqual(wrap("open"));
			expect(validateUnchanged(schema, wrap("open"), "p")).toEqual({
				status: "unchanged",
			});
		});

		it("must accept its own output", () => {
			const leaf: AnySchema = prop.string();
			replaceValidate(leaf, () => (value) => ({ value: `${value}!` }));
			expect(() => normalizeValue(contain(leaf), wrap("a"), "p")).toThrow(
				"the schema changed the value",
			);
		});
	});

	it("does not pass the replacement on to a copy", () => {
		const schema: AnySchema = prop.string();
		replaceValidate(schema, refuseBlocked);
		expect(normalizeValue(schema.optional(), "blocked", "p")).toBe("blocked");
	});
});
