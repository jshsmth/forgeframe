import { resolve } from "node:path";
import { defineConfig } from "vite";
import {
	certificatePlugins,
	sourceAlias,
	versionDefine,
} from "./vite.shared.ts";

export default defineConfig(({ command }) => ({
	plugins: [
		...certificatePlugins(command),
		{
			name: "forgeframe-playground-post-fallback",
			configureServer(server) {
				server.middlewares.use((request, _response, next) => {
					if (request.method === "POST") {
						request.method = "GET";
					}
					next();
				});
			},
		},
	],
	root: resolve(import.meta.dirname, "host"),
	cacheDir: resolve(import.meta.dirname, "node_modules/.vite-host"),
	define: {
		...versionDefine,
		// Browser tests turn this on to reach the payment host's ready props.
		__FORGEFRAME_PAYMENT_TEST_HOOK__: "false",
	},
	resolve: { alias: sourceAlias },
	server: {
		port: 5174,
		strictPort: true,
	},
	build: {
		outDir: resolve(import.meta.dirname, "dist/host"),
		emptyOutDir: true,
		rolldownOptions: {
			input: {
				main: resolve(import.meta.dirname, "host/index.html"),
				payment: resolve(import.meta.dirname, "host/payment.html"),
			},
		},
	},
}));
