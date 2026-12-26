import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { PluginOption } from "vite";
import mkcert from "vite-plugin-mkcert";

const { version } = JSON.parse(
	readFileSync(
		resolve(import.meta.dirname, "../forgeframe/package.json"),
		"utf8",
	),
) as { version: string };

export const versionDefine = {
	__FORGEFRAME_VERSION__: JSON.stringify(version),
};

export const sourceAlias = {
	forgeframe: resolve(import.meta.dirname, "../forgeframe/src/index.ts"),
};

export function certificatePlugins(command: "build" | "serve"): PluginOption[] {
	return command === "serve" && process.env.FORGEFRAME_SKIP_MKCERT !== "1"
		? [mkcert()]
		: [];
}
