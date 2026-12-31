/**
 * The property names that the build shortens. Each must be private to one copy
 * of ForgeFrame: a page, the other window or another copy that uses the name
 * would no longer find the property.
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseSync } from "vite";
import { describe, expect, it } from "vitest";
import { internalNames } from "../../internal-names";

const packageRoot = resolve(import.meta.dirname, "../..");

type Node = Record<string, unknown> & { type: string };

const isNode = (value: unknown): value is Node =>
	typeof value === "object" && value !== null && "type" in value;

/** Calls `visit` for a node and all nodes in it, until it returns `false`. */
function walk(value: unknown, visit: (node: Node) => boolean | undefined) {
	if (Array.isArray(value)) for (const entry of value) walk(entry, visit);
	else if (isNode(value) && visit(value) !== false)
		for (const child of Object.values(value)) walk(child, visit);
}

const sources = readdirSync(resolve(packageRoot, "src"), { recursive: true })
	.map(String)
	.filter((file) => /\.tsx?$/.test(file))
	.map((file) => {
		const code = readFileSync(resolve(packageRoot, "src", file), "utf8");
		return { file, ast: parseSync(file, code).program, code };
	});

/** The name of a property that code reads, sets, declares or destructures. */
function propertyName(node: Node): string | undefined {
	const key =
		node.type === "MemberExpression" ? node.property : (node.key as unknown);
	if (node.computed || !isNode(key) || key.type !== "Identifier") return;
	return key.name as string;
}

/** Names that a type, an interface or a class declares in the given sources. */
function declaredNames(files: RegExp): Set<string> {
	const names = new Set<string>();
	for (const { file, ast } of sources) {
		if (!files.test(file)) continue;
		walk(ast, (node) => {
			const name = propertyName(node);
			if (
				name &&
				/^(?:TS(?:Property|Method)Signature|(?:Property|Method)Definition)$/.test(
					node.type,
				)
			)
				names.add(name);
			return undefined;
		});
	}
	return names;
}

/** Members of the public schema classes, apart from private and internal ones. */
function publicSchemaMembers(): Set<string> {
	const names = new Set<string>();
	for (const { file, ast, code } of sources) {
		if (!/^props\/prop\//.test(file)) continue;
		walk(ast, (node) => {
			if (!/^(?:Property|Method)Definition$/.test(node.type)) return undefined;
			const name = propertyName(node);
			const comment = code
				.slice(0, node.start as number)
				.match(/\/\*\*(?:(?!\*\/)[\s\S])*\*\/\s*$/)?.[0];
			// An override is as public as the member it replaces.
			const isInternal =
				node.accessibility || node.override || comment?.includes("@internal");
			if (name && !isInternal) names.add(name);
			return undefined;
		});
	}
	return names;
}

const listedIn = (names: Iterable<string>) => {
	const other = new Set(names);
	return internalNames.filter((name) => other.has(name));
};

describe("property names that the build shortens", () => {
	it("should each be a property in the source, listed once", () => {
		const used = new Set<string>();
		for (const { ast } of sources)
			walk(ast, (node) => {
				const name = propertyName(node);
				if (name) used.add(name);
				return undefined;
			});
		expect(internalNames.filter((name) => !used.has(name))).toEqual([]);
		expect(new Set(internalNames).size).toBe(internalNames.length);
	});

	it("should not be in the public types", () => {
		const names = declaredNames(/^(?:types\/|props\/schema|drivers\/)/);
		expect(names).toContain("updateProps");
		expect(names).toContain("prerenderTemplate");
		expect(listedIn(names)).toEqual([]);
		expect(publicSchemaMembers()).toContain("nonempty");
		expect(listedIn(publicSchemaMembers())).toEqual([]);
	});

	it("should not be on the wire", () => {
		const names = declaredNames(
			/^(?:communication\/(?:types|wire-error|release)|utils\/wire-value|window\/types)\.ts$/,
		);
		expect(names).toContain("sessionId");
		expect(names).toContain("protocolVersion");
		expect(listedIn(names)).toEqual([]);
	});

	it("should not be read from a schema of another copy", () => {
		const names = declaredNames(/^props\/function-checks\.ts$/);
		expect(names).toContain("_functionChecks");
		expect(names).toContain("args");
		expect(listedIn(names)).toEqual([]);
	});

	it("should not also be a string, which the build does not change", () => {
		const names = new Set<string>();
		for (const { ast } of sources)
			walk(ast, (node) => {
				if (node.type.startsWith("TS") && node.type !== "TSAsExpression")
					return false;
				const text =
					node.type === "TemplateElement"
						? (node.value as { raw: string }).raw
						: node.type === "Literal" && node.value;
				if (typeof text === "string" && /^[\w$]+$/.test(text)) names.add(text);
				return undefined;
			});
		expect(names).toContain("hostOrigins");
		expect(listedIn(names)).toEqual([]);
	});
});
