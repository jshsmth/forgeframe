// Canonical text of a value: identity with input objects, prototypes, key order, descriptors, cycles.
export function indexGraph(root) {
	const ids = new Map();
	const todo = [root];
	while (todo.length) {
		const v = todo.shift();
		if ((typeof v !== "object" || v === null) && typeof v !== "function")
			continue;
		if (ids.has(v)) continue;
		ids.set(v, `in${ids.size}`);
		let keys;
		try {
			keys = Reflect.ownKeys(v);
		} catch {
			continue;
		}
		if (typeof v === "function") continue;
		for (const k of keys) {
			let d;
			try {
				d = Object.getOwnPropertyDescriptor(v, k);
			} catch {
				continue;
			}
			if (d && "value" in d) todo.push(d.value);
		}
	}
	return ids;
}
/** Where an error was made, which differs between two runs. Each engine has its own. */
const MADE_AT = new Set(
	"stack line column sourceURL fileName lineNumber columnNumber".split(" "),
);
/** A window has thousands of fields. Another site's has no document to read. */
const isWindow = (v) =>
	Object.hasOwn(v, "window") && Object.hasOwn(v, "frames");
const isErrorLike = (v) => v instanceof Error || Object.hasOwn(v, "stack");
export function describe(value, inputIds = new Map()) {
	const seen = new Map();
	const go = (v) => {
		if (typeof v === "string") return JSON.stringify(v);
		if (Object.is(v, -0)) return "-0";
		if (typeof v === "bigint") return `${v}n`;
		if (typeof v === "symbol") return v.toString();
		if ((typeof v !== "object" || v === null) && typeof v !== "function")
			return String(v);
		if (inputIds.has(v)) return `<${inputIds.get(v)}>`;
		if (seen.has(v)) return `<out${seen.get(v)}>`;
		seen.set(v, seen.size);
		if (typeof v === "function") return `fn:${v.name}`;
		if (isWindow(v)) return "window";
		const p = Object.getPrototypeOf(v);
		const proto =
			p === Object.prototype
				? "O"
				: p === Array.prototype
					? "A"
					: p === null
						? "null"
						: p === Date.prototype
							? `D${+v}`
							: (p.constructor?.name ?? "?");
		return `${proto}${v instanceof RegExp ? v : ""}{${Reflect.ownKeys(v)
			.filter((k) => !(MADE_AT.has(k) && isErrorLike(v)))
			.map((k) => {
				const d = Object.getOwnPropertyDescriptor(v, k);
				return `${String(k)}${d.enumerable ? "" : "!e"}${d.configurable ? "" : "!c"}:${"value" in d ? (d.writable ? "" : "!w") + go(d.value) : "accessor"}`;
			})
			.join(",")}}`;
	};
	return go(value);
}
