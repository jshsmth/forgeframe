/**
 * Integration tests for errors and regular expressions as values: in props,
 * exports, arguments and results, checked and unchecked, at any depth.
 */
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { create, ForgeFrameError, prop } from "@/index";
import { propsToRequestParams } from "@/props/normalize";
import { forgeFrameError } from "../forgeframe-error";
import { createIframeIntegrationHarness } from "./helpers";

const url = "https://host.example.com/widget";

/** A value from another window's realm. */
const foreign = (code: string): unknown => runInNewContext(code);

type Echo = (value: unknown) => Promise<unknown>;

/** Renders a component, and sends values through every place they can go. */
async function connect() {
	const definitions = {
		value: prop.any().optional(),
		echo: prop.function.unchecked<(value: unknown) => unknown>(),
		checkedEcho: prop.function({
			args: [prop.any()],
			returns: prop.any(),
		}),
	};
	const harness = createIframeIntegrationHarness();
	const received: unknown[] = [];
	const echo = (value: unknown) => {
		received.push(value);
		return value;
	};
	const instance = create({ tag: "error-values", url, props: definitions })({
		echo,
		checkedEcho: echo as never,
	});
	const { host, hostProps } = await harness.renderHost(instance, definitions);
	await host.export({ echo });
	const call = (run: Echo) => async (value: unknown) => {
		const result = await run(value);
		return [received.at(-1), result];
	};
	const exported = instance.exports as unknown as { echo: Echo };
	return {
		"a prop": async (value: unknown) => {
			await instance.updateProps({ value: value as object });
			return [hostProps.value];
		},
		"an export": async (value: unknown) => {
			await host.export({ value, echo });
			return [(instance.exports as unknown as { value: unknown }).value];
		},
		"a callback's argument and result": call(hostProps.echo as Echo),
		"a checked callback's argument and result": call(
			hostProps.checkedEcho as Echo,
		),
		"an exported method's argument and result": call(exported.echo),
	};
}
const PLACES = [
	"a prop",
	"an export",
	"a callback's argument and result",
	"a checked callback's argument and result",
	"an exported method's argument and result",
] as const;

/** An error class from before classes, which no engine marks as an error. */
const LegacyError = function (this: Error) {
	this.message = "failed";
} as unknown as new () => Error;
LegacyError.prototype = Object.create(Error.prototype);

const coded = (error: Error, code: unknown) => Object.assign(error, { code });

const ERRORS: [name: string, make: () => unknown, cause: object | undefined][] =
	[
		["an Error", () => new Error("failed"), { name: "Error" }],
		[
			"a TypeError with a code",
			() => coded(new TypeError("failed"), "E_TYPE"),
			{ name: "TypeError", code: "E_TYPE" },
		],
		[
			"an error from another window",
			() => foreign("Object.assign(new RangeError('failed'), {code: 7})"),
			{ name: "RangeError", code: 7 },
		],
		[
			"a DOMException",
			() => new DOMException("failed", "AbortError"),
			{ name: "AbortError", code: 20 },
		],
		[
			"an AggregateError",
			() => new AggregateError([new Error("inner")], "failed"),
			{ name: "AggregateError" },
		],
		[
			"a ForgeFrameError",
			() => new ForgeFrameError("CLOSED", "failed"),
			{ name: "ForgeFrameError", code: "CLOSED" },
		],
		[
			"an error with private details",
			() =>
				Object.assign(new Error("failed", { cause: "secret" }), {
					code: { secret: true },
					config: { token: "secret" },
				}),
			{ name: "Error" },
		],
		[
			"an error that converts itself to JSON",
			() =>
				Object.assign(new Error("failed"), {
					toJSON: () => ({ message: "failed", headers: "secret" }),
				}),
			{ name: "Error" },
		],
		[
			"an old-style error class",
			() => {
				return new LegacyError();
			},
			{ name: "Error" },
		],
	];

const PATTERNS: [name: string, make: () => unknown, expected: RegExp][] = [
	["a pattern", () => /^a+$/i, /^a+$/i],
	["an empty pattern", () => /(?:)/, /(?:)/],
	["every flag", () => /[/\n]é/dgimsuy, /[/\n]é/dgimsuy],
	["a pattern from another window", () => foreign("/b(?<c>d)/g"), /b(?<c>d)/g],
];

afterEach(() => {
	vi.restoreAllMocks();
});

describe.each(PLACES)("in %s", (place) => {
	it.each(ERRORS)("%s arrives as an Error", async (_name, make, cause) => {
		const send = (await connect())[place];
		for (const wrap of [
			(value: unknown) => value,
			(value: unknown) => ({ list: [{ value }] }),
		])
			for (const sent of await send(wrap(make()))) {
				const error = (
					wrap("") === ""
						? sent
						: (sent as { list: [{ value: unknown }] }).list[0].value
				) as Error;
				expect(error).toBeInstanceOf(Error);
				expect(Object.getPrototypeOf(error)).toBe(Error.prototype);
				expect(error.message).toBe("failed");
				expect(error.cause).toStrictEqual(cause);
				expect(Object.getOwnPropertyNames(error).sort()).toEqual([
					"cause",
					"message",
					"stack",
				]);
				expect(JSON.stringify([error.cause, error.message])).not.toContain(
					"secret",
				);
			}
	});

	it.each(PATTERNS)("%s arrives as a RegExp", async (_name, make, expected) => {
		const send = (await connect())[place];
		const pattern = make() as RegExp;
		pattern.lastIndex = 3;
		for (const sent of await send({ list: [pattern] })) {
			const [received] = (sent as { list: [RegExp] }).list;
			expect(received).toEqual(expected);
			expect(received).toBeInstanceOf(RegExp);
			expect(received.lastIndex).toBe(0);
		}
	});
});

describe("an error sent on", () => {
	it("keeps the name and the code of the first window", async () => {
		const send = (await connect())["a callback's argument and result"];
		const [, first] = await send(coded(new TypeError("failed"), "E_TYPE"));
		const [, second] = await send(first);
		expect((second as Error).cause).toStrictEqual({
			name: "TypeError",
			code: "E_TYPE",
		});
	});
});

describe("a pattern this browser cannot build", () => {
	const unbuildable = () => {
		const pattern = /a/;
		// Stands for syntax that only the sending browser knows.
		vi.spyOn(pattern, "source", "get").mockReturnValue("(?<later>");
		return pattern;
	};

	it.each([
		["a prop", "value.list.0"],
		["an export", "value.list.0"],
		["a callback's argument and result", "args.0.list.0"],
		["a checked callback's argument and result", "args.0.list.0"],
		["an exported method's argument and result", "args.0.list.0"],
	] as const)("rejects in %s with its path", async (place, path) => {
		const send = (await connect())[place];
		await expect(send({ list: [unbuildable()] })).rejects.toThrow(
			forgeFrameError(
				"VALIDATION",
				`This browser cannot build the regular expression at ${path}: `,
			),
		);
		await expect(send("recovered")).resolves.toContain("recovered");
	});

	it("rejects in a result with its path", async () => {
		const definitions = { make: prop.function.unchecked<() => unknown>() };
		const harness = createIframeIntegrationHarness();
		const instance = create({ tag: "error-results", url, props: definitions })({
			make: () => ({ deep: unbuildable() }),
		});
		const { hostProps } = await harness.renderHost(instance, definitions);
		await expect(hostProps.make()).rejects.toThrow(
			forgeFrameError("VALIDATION", "regular expression at result.deep: "),
		);
	});
});

describe("schemas", () => {
	const definitions = {
		onFail: prop.function({
			args: [prop.object({ error: prop.error() })],
			returns: prop.regexp().optional(),
		}),
		lastError: prop.error().optional(),
		pattern: prop.regexp().default(/^x$/),
	};

	it("check values from the other window on both sides", async () => {
		const harness = createIframeIntegrationHarness();
		const onFail = vi.fn(() => /a/g as RegExp | undefined);
		const instance = create({ tag: "error-schemas", url, props: definitions })({
			onFail,
			lastError: new TypeError("first"),
		});
		const { hostProps } = await harness.renderHost(instance, definitions);
		expect(hostProps.lastError?.message).toBe("first");
		expect(hostProps.pattern).toEqual(/^x$/);
		await expect(
			hostProps.onFail({ error: foreign("new Error('no')") as Error }),
		).resolves.toEqual(/a/g);
		expect(onFail).toHaveBeenCalledWith({ error: new Error("no") });

		await expect(
			hostProps.onFail({ error: { name: "Error", message: "no" } as Error }),
		).rejects.toThrow(
			forgeFrameError("VALIDATION", "args.0.error: Expected Error, got object"),
		);
		onFail.mockReturnValue("a" as unknown as RegExp);
		await expect(hostProps.onFail({ error: new Error("no") })).rejects.toThrow(
			forgeFrameError("VALIDATION", "Expected RegExp, got string"),
		);
	});

	it.each([
		[prop.regexp(), new Error("a"), "Expected RegExp, got object"],
		[prop.error(), /a/, "Expected Error, got object"],
		[prop.error(), [], "Expected Error, got array"],
	])("name what they got", (schema, value, message) => {
		expect(schema["~standard"].validate(value)).toEqual({
			issues: [{ message }],
		});
	});
});

describe("an error in the first request", () => {
	it.each([
		["queryParam", new Error("no"), "Error"],
		["queryParam", { deep: [/a/] }, "RegExp"],
		["bodyParam", { deep: [new Error("no")] }, "Error"],
		["bodyParam", /a/, "RegExp"],
	] as const)("is refused in a %s", (option, value, kind) => {
		expect(() =>
			propsToRequestParams(
				{ value },
				{ value: { schema: prop.any(), [option]: true } },
				"https://host.example.com",
				option,
			),
		).toThrow(
			forgeFrameError(
				"VALIDATION",
				`Cannot send a URL or body parameter with ${kind === "Error" ? "an Error" : "a RegExp"} in it`,
			),
		);
	});

	it("leaves no frame behind", async () => {
		createIframeIntegrationHarness();
		const container = document.createElement("div");
		document.body.append(container);
		const instance = create({
			tag: "error-first-request",
			url,
			props: { problem: { schema: prop.any(), queryParam: true } },
		})({ problem: { deep: new Error("no") } });
		await expect(instance.render(container)).rejects.toThrow(
			forgeFrameError("VALIDATION", "with an Error in it"),
		);
		expect(container.querySelector("iframe")).toBeNull();
	});
});
