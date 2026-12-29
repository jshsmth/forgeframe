/**
 * Unit tests for `FunctionChecks`: which parsed JSON values become a `Date`
 * before the declared schemas check them.
 */
import { describe, expect, it } from "vitest";
import * as z from "zod";
import { prop } from "@/index";
import { FunctionChecks } from "@/props/function-checks";
import type { StandardSchemaV1 } from "@/types";
import { forgeFrameError } from "../forgeframe-error";

const ISO = "2026-03-01T10:20:30.456Z";

/** What a result schema makes of a value that crossed as JSON. */
const receive = (returns: StandardSchemaV1, value: unknown) =>
	new FunctionChecks({ returns }).checkResult(
		JSON.parse(JSON.stringify(value)),
	);

describe("dates in checked calls", () => {
	it.each([
		["an ordinary time", ISO],
		["the epoch", "1970-01-01T00:00:00.000Z"],
		["the latest time", "+275760-09-13T00:00:00.000Z"],
		["the earliest time", "-271821-04-20T00:00:00.000Z"],
	])("reads %s as a Date", (_kind, text) => {
		expect(receive(prop.date(), text)).toEqual(new Date(text));
	});

	it.each([
		["a date without a time", "2026-03-01"],
		["no milliseconds", "2026-03-01T10:20:30Z"],
		["an offset", "2026-03-01T10:20:30.456+00:00"],
		["a day that does not exist", "2026-02-30T00:00:00.000Z"],
		["surrounding space", ` ${ISO}`],
		["another date format", new Date(ISO).toString()],
		["ordinary text", "tomorrow"],
		["empty text", ""],
	])("refuses text with %s", (_kind, text) => {
		expect(() => receive(prop.date(), text)).toThrow(
			forgeFrameError("VALIDATION", "result: Expected Date, got string"),
		);
	});

	it("refuses a timestamp number and a Date marker record", () => {
		expect(() => receive(prop.date(), Date.parse(ISO))).toThrow(
			forgeFrameError("VALIDATION", "Expected Date, got number"),
		);
		expect(() =>
			receive(prop.date(), { __type__: "date", __value__: ISO }),
		).toThrow(forgeFrameError("VALIDATION", "Expected Date, got object"));
	});

	it("refuses an invalid Date, which crosses as null, unless nullable", () => {
		const invalid = new Date(Number.NaN);
		expect(() => receive(prop.date(), invalid)).toThrow(
			forgeFrameError("VALIDATION", "Expected a value, got null"),
		);
		expect(receive(prop.date().nullable(), invalid)).toBeNull();
	});

	it("applies min and max to the converted Date", () => {
		const bounded = prop
			.date()
			.min(new Date("2026-01-01T00:00:00.000Z"))
			.max(new Date("2026-12-31T00:00:00.000Z"));
		expect(receive(bounded, ISO)).toEqual(new Date(ISO));
		expect(() => receive(bounded, "2025-12-31T23:59:59.999Z")).toThrow(
			forgeFrameError("VALIDATION", "on or after"),
		);
		expect(() => receive(bounded, "2026-12-31T00:00:00.001Z")).toThrow(
			forgeFrameError("VALIDATION", "on or before"),
		);
	});

	const date = new Date(ISO);

	it.each([
		["an object", prop.object({ at: prop.date() }), { at: ISO }, { at: date }],
		["an array", prop.array(prop.date()), [ISO, ISO], [date, date]],
		[
			"a tuple",
			prop.tuple(prop.string(), prop.date()),
			[ISO, ISO],
			[ISO, date],
		],
		["a record", prop.record(prop.date()), { first: ISO }, { first: date }],
		[
			"nested containers",
			prop.object({ list: prop.array(prop.record(prop.date())) }),
			{ list: [{ first: ISO }] },
			{ list: [{ first: date }] },
		],
	])("reads the declared dates in %s", (_kind, schema, value, expected) => {
		expect(receive(schema, value)).toEqual(expected);
	});

	it("reads dates through optional, nullable and default", () => {
		const declared = prop.date();
		const fallback = new Date(0);
		const schema = prop
			.object({
				optional: declared.optional(),
				nullable: declared.nullable(),
				defaulted: declared.default(fallback),
				missing: declared.optional(),
				absent: declared.default(fallback),
				empty: declared.nullable(),
			})
			.optional()
			.nullable()
			.default({
				nullable: null,
				defaulted: fallback,
				absent: fallback,
				empty: null,
			});
		expect(
			receive(schema, {
				optional: ISO,
				nullable: ISO,
				defaulted: ISO,
				empty: null,
			}),
		).toEqual({
			optional: new Date(ISO),
			nullable: new Date(ISO),
			defaulted: new Date(ISO),
			absent: fallback,
			empty: null,
		});
	});

	it("leaves text alone at positions that declare no date", () => {
		const schema = prop.object({
			text: prop.string(),
			any: prop.any(),
			branch: prop.union(prop.string(), prop.date()),
			library: z.string() as never,
		});
		const value = {
			text: ISO,
			any: { at: ISO },
			branch: ISO,
			library: ISO,
			undeclared: ISO,
		};
		expect(receive(schema, value)).toEqual(value);
	});

	it("does not look for dates in unions or other libraries' schemas", () => {
		expect(() => receive(prop.union(prop.date()), ISO)).toThrow(
			forgeFrameError("VALIDATION", "Expected Date, got string"),
		);
		expect(() => receive(z.date(), ISO)).toThrow(forgeFrameError("VALIDATION"));
	});

	it("ignores fields named like inherited members", () => {
		const schema = prop.object({ at: prop.date() });
		const value = JSON.parse(
			`{"at":"${ISO}","constructor":"${ISO}","toString":"${ISO}","__proto__":"${ISO}"}`,
		);
		const received = receive(schema, value) as Record<string, unknown>;
		expect(received.at).toEqual(new Date(ISO));
		expect(received.constructor).toBe(ISO);
		expect(Object.getPrototypeOf(received)).toBe(Object.prototype);
	});

	it("reports a value of the wrong shape as before", () => {
		expect(() => receive(prop.array(prop.date()), { 0: ISO })).toThrow(
			forgeFrameError("VALIDATION", "Expected array, got object"),
		);
		expect(() => receive(prop.object({ at: prop.date() }), null)).toThrow(
			forgeFrameError("VALIDATION", "got null"),
		);
	});
});
