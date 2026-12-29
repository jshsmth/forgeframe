// Serves this folder on two ports, so the page and the widget are cross-origin.
import { resolve } from "node:path";
import { createServer } from "vite";
import library from "../packages/forgeframe/vite.config.ts";

for (const port of [5173, 5174]) {
	const server = await createServer({
		configFile: false,
		root: import.meta.dirname,
		cacheDir: resolve(import.meta.dirname, `../node_modules/.vite-dev-${port}`),
		define: library.define,
		resolve: {
			alias: {
				forgeframe: resolve(
					import.meta.dirname,
					"../packages/forgeframe/src/index.ts",
				),
			},
		},
		server: { port, strictPort: true },
	});
	await server.listen();
}

console.log("Dev page: http://localhost:5173");
