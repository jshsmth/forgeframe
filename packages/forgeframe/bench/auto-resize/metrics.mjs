/**
 * Measures the complexity of versions of `core/host/auto-resize.ts`.
 *
 *   node packages/forgeframe/bench/auto-resize/metrics.mjs base=git:a7b4301 new=.
 *
 * - `lines`: lines that hold code. A line that is only a comment does not count.
 * - `bindings`: variables that are assigned again after their declaration.
 * - `state`: the values in them. A record counts once for each field, and a
 *   `Map` or a `Set` counts as one, so that moving variables into an
 *   object does not make the number smaller. A size is one value.
 * - `shared`: the state that more than one function reads or writes, apart from
 *   the declaration.
 * - `decisions`: every `if`, `?:`, `&&`, `||`, `??`, `?.`, loop, `case` and default.
 * - `cyclomatic`: the decisions plus one for each function, added up.
 * - `worst`: the most complex function on its own, without the functions in it.
 * - `minified`, `gzip`: the bytes of the module alone, with its imports outside.
 */
import process from "node:process";
import { gzipSync } from "node:zlib";
import { minifySync, parseSync, transformWithOxc } from "vite";
import { FILE, readSource } from "./sources.mjs";

const FUNCTIONS = new Set([
	"FunctionDeclaration",
	"FunctionExpression",
	"ArrowFunctionExpression",
]);
const DECISIONS = new Set([
	"IfStatement",
	"ConditionalExpression",
	"LogicalExpression",
	"ForStatement",
	"ForInStatement",
	"ForOfStatement",
	"WhileStatement",
	"DoWhileStatement",
	"CatchClause",
	"AssignmentPattern",
]);
/** The mean of these four, each as a share of the baseline, ranks the versions. */
const RANKED = ["lines", "shared", "cyclomatic", "minified"];
const SIZES = new Set(["ContentSize", "Size"]);
const CONTAINERS = new Set(["Map", "Set"]);

const isDecision = (node) =>
	DECISIONS.has(node.type) ||
	(node.type === "SwitchCase" && node.test) ||
	(node.type === "AssignmentExpression" &&
		["&&=", "||=", "??="].includes(node.operator)) ||
	node.optional === true;

/** Calls `visit(node, functions)` with the functions around each node, outermost first. */
function walk(node, visit, functions = []) {
	if (!node || typeof node !== "object") return;
	if (Array.isArray(node)) {
		for (const child of node) walk(child, visit, functions);
		return;
	}
	if (typeof node.type !== "string") return;
	visit(node, functions);
	const inner = FUNCTIONS.has(node.type) ? [...functions, node] : functions;
	for (const [key, child] of Object.entries(node))
		if (key !== "parent") walk(child, visit, inner);
}

function countLines(source, comments) {
	let code = source;
	for (const { start, end } of comments)
		code =
			code.slice(0, start) +
			code.slice(start, end).replace(/[^\n]/g, " ") +
			code.slice(end);
	return code.split("\n").filter((line) => line.trim()).length;
}

/** How many values a type has: its fields, or one for anything that is not a record. */
function fieldsOfType(type, types) {
	const names = new Set();
	const collect = (node) => {
		if (node?.type === "TSTypeLiteral" || node?.type === "TSInterfaceBody")
			for (const member of node.members ?? node.body)
				names.add(member.key.name);
		else if (node?.type === "TSUnionType") node.types.forEach(collect);
		else if (node?.type === "TSTypeReference")
			collect(!SIZES.has(node.typeName.name) && types.get(node.typeName.name));
	};
	collect(type);
	return Math.max(1, names.size);
}

function countValues({ id, init }, types) {
	const annotated = fieldsOfType(id.typeAnnotation?.typeAnnotation, types);
	const name = id.typeAnnotation?.typeAnnotation.typeName?.name;
	const isRecord = init?.type === "ObjectExpression" && !SIZES.has(name);
	const written = isRecord ? init.properties.length : 1;
	return Math.max(annotated, written);
}

export async function measureComplexity(source) {
	const { program, comments, errors } = parseSync(FILE, source);
	if (errors.length > 0) throw new Error(errors[0].message);
	const types = new Map();
	const declared = new Map();
	const assigned = new Set();
	const users = new Map();
	const declarations = new Set();
	const complexity = new Map();
	let decisions = 0;
	const declare = (name, values, always) => {
		if (declared.has(name)) throw new Error(`Two variables named ${name}`);
		declared.set(name, { values, always });
	};
	walk(program, (node) => {
		if (node.type === "TSTypeAliasDeclaration")
			types.set(node.id.name, node.typeAnnotation);
		if (node.type === "TSInterfaceDeclaration")
			types.set(node.id.name, node.body);
	});
	walk(program, (node, functions) => {
		if (FUNCTIONS.has(node.type)) complexity.set(node, 1);
		if (isDecision(node)) {
			decisions++;
			const around = functions.at(-1);
			if (around) complexity.set(around, complexity.get(around) + 1);
		}
		if (node.type === "VariableDeclaration" && functions.length > 0)
			for (const declarator of node.declarations) {
				const { id, init } = declarator;
				declarations.add(id);
				const isContainer =
					init?.type === "NewExpression" && CONTAINERS.has(init.callee.name);
				if (node.kind === "let" && id.type === "Identifier")
					declare(id.name, countValues(declarator, types), false);
				else if (isContainer && id.type === "Identifier")
					declare(id.name, 1, true);
				// A constant record counts when something writes to its fields.
				else if (init?.type === "ObjectExpression" && id.type === "Identifier")
					if (!declared.has(id.name))
						declare(id.name, countValues(declarator, types), false);
			}
		const written =
			node.type === "AssignmentExpression"
				? node.left
				: node.type === "UpdateExpression"
					? node.argument
					: undefined;
		if (written) {
			let target = written;
			while (target.type === "MemberExpression") target = target.object;
			if (target.type === "Identifier") assigned.add(target.name);
			if (target.type === "ArrayPattern" || target.type === "ObjectPattern")
				walk(
					target,
					(part) => part.type === "Identifier" && assigned.add(part.name),
				);
		}
		if (node.type === "Identifier" && !declarations.has(node)) {
			if (!users.has(node.name)) users.set(node.name, new Set());
			users.get(node.name).add(functions.at(-1));
		}
	});
	const mutable = [...declared].filter(
		([name, { always }]) => always || assigned.has(name),
	);
	const total = (list) => list.reduce((sum, [, { values }]) => sum + values, 0);
	const code = (await transformWithOxc(source, FILE)).code;
	const { code: minified } = minifySync(FILE.replace(/ts$/, "js"), code, {
		module: true,
		compress: true,
		mangle: true,
	});
	return {
		lines: countLines(source, comments),
		bindings: mutable.length,
		state: total(mutable),
		shared: total(mutable.filter(([name]) => users.get(name)?.size > 1)),
		functions: complexity.size,
		decisions,
		cyclomatic: decisions + complexity.size,
		worst: Math.max(...complexity.values()),
		minified: minified.length,
		gzip: gzipSync(minified, { level: 9 }).length,
		names: mutable.map(([name]) => name).join(" "),
	};
}

/** Prints a table, and returns the score of each version against the first one. */
export function printComplexity(rows) {
	for (const [label, { names }] of Object.entries(rows))
		console.log(`${label} state: ${names}`);
	console.table(
		Object.fromEntries(
			Object.entries(rows).map(([label, { names, ...row }]) => [label, row]),
		),
	);
	const [[baseLabel, base], ...others] = Object.entries(rows);
	const scores = { [baseLabel]: 1 };
	for (const [label, row] of others) {
		const ratios = RANKED.map((key) => row[key] / base[key]);
		scores[label] = ratios.reduce((a, b) => a + b) / ratios.length;
		const shares = Object.keys(row)
			.filter((key) => key !== "names")
			.map((key) => `${key} ${Math.round((100 * row[key]) / base[key])}%`);
		console.log(
			`${label} score ${(100 * scores[label]).toFixed(1)}% | ${shares.join(", ")}`,
		);
	}
	return scores;
}

if (process.argv[1] === import.meta.filename) {
	const rows = {};
	for (const argument of process.argv.slice(2)) {
		const [label, location] = argument.split(/=(.*)/s);
		rows[label] = await measureComplexity(readSource(location));
	}
	printComplexity(rows);
}
