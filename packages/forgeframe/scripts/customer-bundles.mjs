import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, gzip } from "node:zlib";
import { build } from "vite";

const toGzip = promisify(gzip);
const toBrotli = promisify(brotliCompress);

/** What the pages that use ForgeFrame import from an entry. */
export const customerPages = {
	"everything from forgeframe": 'export * from "forgeframe";',
	"initHost only (widget page)": 'export { initHost } from "forgeframe";',
	"create and prop (embedding page)":
		'export { create, prop } from "forgeframe";',
	"create and three prop types":
		'import { create, prop } from "forgeframe"; export const Card = create({ tag: "card", url: "https://widget.example/", props: { id: prop.string(), count: prop.number(), onPay: prop.function({ args: [] }) } });',
	"create only": 'export { create } from "forgeframe";',
	"the React entry": 'export * from "forgeframe/react";',
};

const PAGE = "\0customer-page";

/**
 * Bundles a page's code as a customer's Vite build does: minified, with only
 * the parts of the installed package that the page imports.
 *
 * @param {string} code The page's module
 * @param {Record<string, string>} packageFiles The file behind each import
 * @returns {Promise<{ code: string, map: object }>}
 */
export async function bundlePage(code, packageFiles) {
	const { output } = await build({
		configFile: false,
		logLevel: "error",
		root: dirname(Object.values(packageFiles)[0]),
		plugins: [
			{
				name: "customer-page",
				enforce: "pre",
				resolveId: (id) =>
					id === PAGE
						? id
						: packageFiles[id] && {
								id: resolve(packageFiles[id]),
								moduleSideEffects: false,
							},
				load(id) {
					if (id === PAGE) return code;
					// A build made for measuring leads each byte back to its source.
					if (!existsSync(`${id}.map`)) return undefined;
					return {
						code: readFileSync(id, "utf8"),
						map: readFileSync(`${id}.map`, "utf8"),
					};
				},
			},
		],
		build: {
			write: false,
			sourcemap: "hidden",
			modulePreload: false,
			rolldownOptions: {
				input: PAGE,
				external: ["react"],
				preserveEntrySignatures: "strict",
			},
		},
	});
	if (output.filter(({ type }) => type === "chunk").length !== 1)
		throw new Error("A page is expected to bundle into one file");
	return output[0];
}

/** The sizes of a file as published and as servers send it. */
export async function compressedSizes(code) {
	const [gzipped, brotli] = await Promise.all([
		toGzip(code, { level: 9 }),
		toBrotli(code),
	]);
	return {
		raw: Buffer.byteLength(code),
		gzip: gzipped.length,
		brotli: brotli.length,
	};
}
