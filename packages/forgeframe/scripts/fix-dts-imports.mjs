import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const distDir = resolve(import.meta.dirname, "../dist");
const importPattern = /(from\s+|import\(\s*)(['"])(\.\.?\/[^'"]+)\2/g;

function declarationSpecifier(file, specifier) {
	const target = resolve(dirname(file), specifier);
	if (existsSync(`${target}.d.ts`)) return `${specifier}.js`;
	if (existsSync(resolve(target, "index.d.ts"))) return `${specifier}/index.js`;
	return specifier;
}

for (const entry of readdirSync(distDir, { recursive: true })) {
	if (!entry.endsWith(".d.ts")) continue;
	const file = resolve(distDir, entry);
	writeFileSync(
		file,
		readFileSync(file, "utf8").replace(
			importPattern,
			(_match, prefix, quote, specifier) =>
				`${prefix}${quote}${declarationSpecifier(file, specifier)}${quote}`,
		),
	);
}
