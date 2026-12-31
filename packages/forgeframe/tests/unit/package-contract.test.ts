/**
 * Package contract checks for the public npm artifact shape.
 *
 * These tests keep README/package/build configuration aligned with what ships:
 * the root `forgeframe` entry and the `forgeframe/react` subpath as ES modules,
 * built together, and a classic script for pages without a build step. The
 * script is a file to serve, not a package entry point.
 */

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { requireValue } from "../require-value";

type RootPackageJson = {
	scripts: Record<string, string>;
};

type ForgeFramePackageJson = {
	scripts: Record<string, string>;
	module: string;
	exports: unknown;
	peerDependencies?: Record<string, string>;
	peerDependenciesMeta?: Record<string, { optional?: boolean }>;
	dependencies?: Record<string, string>;
	devDependencies?: Record<string, string>;
};

const testDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(testDir, "../../../..");
const packageRoot = resolve(repoRoot, "packages/forgeframe");

function readText(path: string): string {
	return readFileSync(path, "utf8");
}

function readJson<T>(path: string): T {
	return JSON.parse(readText(path)) as T;
}

/**
 * Runs a release script from a copy of the package that has the given
 * version, since the scripts read the version from `../package.json`.
 */
function runReleaseScript(
	script: string,
	version: string,
	env: Record<string, string> = {},
) {
	const dir = mkdtempSync(join(tmpdir(), "forgeframe-release-"));
	try {
		mkdirSync(join(dir, "scripts"));
		copyFileSync(
			resolve(packageRoot, "scripts", script),
			join(dir, "scripts", script),
		);
		writeFileSync(join(dir, "package.json"), JSON.stringify({ version }));
		return spawnSync(process.execPath, [join(dir, "scripts", script)], {
			encoding: "utf8",
			env: { ...process.env, ...env },
		});
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

describe("package contract", () => {
	it("should expose the root and React ESM entrypoints only", () => {
		const packageJson = readJson<ForgeFramePackageJson>(
			resolve(packageRoot, "package.json"),
		);

		expect(packageJson.module).toBe("./dist/forgeframe.js");
		expect(packageJson.exports).toEqual({
			".": {
				types: "./dist/index.d.ts",
				import: "./dist/forgeframe.js",
				default: "./dist/forgeframe.js",
			},
			"./react": {
				types: "./dist/react.d.ts",
				import: "./dist/react.js",
				default: "./dist/react.js",
			},
		});
	});

	it("should declare React and its types as optional peers only", () => {
		const packageJson = readJson<ForgeFramePackageJson>(
			resolve(packageRoot, "package.json"),
		);

		expect(packageJson.dependencies).toBeUndefined();
		expect(packageJson.peerDependencies).toEqual({
			"@types/react": ">=16.8.0",
			react: ">=16.8.0",
		});
		expect(packageJson.peerDependenciesMeta).toEqual({
			"@types/react": { optional: true },
			react: { optional: true },
		});
	});

	it("should keep the 2.x release that tests run against out of the package", () => {
		const root = readJson<ForgeFramePackageJson>(
			resolve(repoRoot, "package.json"),
		);

		expect(root.devDependencies?.["forgeframe-v2"]).toMatch(
			/^npm:forgeframe@2\.\d+\.\d+$/,
		);
		expect(readText(resolve(packageRoot, "package.json"))).not.toContain(
			"forgeframe-v2",
		);
	});

	it("should keep testing against the first 3.x release, outside the package", () => {
		const root = readJson<ForgeFramePackageJson>(
			resolve(repoRoot, "package.json"),
		);

		expect(root.devDependencies?.["forgeframe-v3"]).toBe(
			"npm:forgeframe@3.0.0",
		);
		expect(readText(resolve(packageRoot, "package.json"))).not.toContain(
			"forgeframe-v3",
		);
	});

	it("should give the README's React example the tag that its host example serves", () => {
		const guide = readText(resolve(repoRoot, "README.md")).split(
			"### 1. Define a Component",
		)[1];
		const tags = [...requireValue(guide).matchAll(/^ {2}tag: '([^']+)'/gm)].map(
			([, tag]) => tag,
		);

		expect(tags).toEqual(["login-form", "login-form"]);
	});

	it("should build both entries in one ESM library build", () => {
		const viteConfig = readText(resolve(packageRoot, "vite.config.ts"));

		expect(viteConfig).toMatch(/formats:\s*\[\s*["']es["']\s*,?\s*\]/);
	});

	it("should build the classic script after the ESM build, which empties dist", () => {
		const { scripts } = readJson<ForgeFramePackageJson>(
			resolve(packageRoot, "package.json"),
		);

		expect(scripts.build).toContain(
			"vite build && vite build --config vite.config.global.ts",
		);
	});

	it("should gate release scripts on the full prepublish check", () => {
		const rootPackageJson = readJson<RootPackageJson>(
			resolve(repoRoot, "package.json"),
		);
		const releaseCheck = rootPackageJson.scripts["release:check"];
		const typecheck = rootPackageJson.scripts.typecheck;

		const packageJson = readJson<ForgeFramePackageJson>(
			resolve(packageRoot, "package.json"),
		);
		// Releases publish only from the Release workflow, with provenance.
		expect(rootPackageJson.scripts.release).toBeUndefined();
		expect(packageJson.scripts.prepublishOnly).toBe(
			"npm run release:check --prefix ../..",
		);
		expect(typecheck).toContain("npm run typecheck -w forgeframe");
		expect(typecheck).toContain("tsc -p dev");
		expect(releaseCheck).toContain("npm run lint");
		expect(releaseCheck).toContain("npm run typecheck");
		expect(releaseCheck).toContain("npm run test:coverage");
		expect(releaseCheck).toContain("npm audit");
		expect(releaseCheck).not.toContain("npm audit --omit=dev");
		expect(releaseCheck).toMatch(/npm run build && npm run size/);
	});

	it.each([
		{
			label: "within",
			shared: 1024,
			react: 1024,
			global: 1024,
			rootImport: `import{a as e}from"./shared-abc.js";`,
			failing: [],
		},
		// Random bytes do not compress, so these exceed both budgets. The root
		// entry counts the shared chunk it imports, in either minified form.
		{
			label: "over",
			shared: 160 * 1024,
			react: 1024,
			global: 1024,
			rootImport: `import{a as e}from"./shared-abc.js";`,
			failing: ["forgeframe.js"],
		},
		{
			label: "over",
			shared: 160 * 1024,
			react: 1024,
			global: 1024,
			rootImport: `export*from"./shared-abc.js";`,
			failing: ["forgeframe.js"],
		},
		{
			label: "over",
			shared: 1024,
			react: 20 * 1024,
			global: 1024,
			rootImport: `import{a as e}from"./shared-abc.js";`,
			failing: ["react.js"],
		},
		{
			label: "over",
			shared: 1024,
			react: 1024,
			global: 160 * 1024,
			rootImport: `import{a as e}from"./shared-abc.js";`,
			failing: ["forgeframe.global.js"],
		},
	])(
		"should check each entry's size budget, with its shared chunks, for a build $label budget ($rootImport)",
		({ shared, react, global, rootImport, failing }) => {
			const dir = mkdtempSync(join(tmpdir(), "forgeframe-size-"));
			try {
				const filler = (bytes: number) => randomBytes(bytes).toString("base64");
				writeFileSync(
					join(dir, "shared-abc.js"),
					`export const a="${filler((shared * 3) / 4)}";`,
				);
				// Compact, as a minifier writes it.
				writeFileSync(
					join(dir, "forgeframe.js"),
					`${rootImport}\nexport const create=1,prop=2,initHost=3;`,
				);
				writeFileSync(
					join(dir, "react.js"),
					`import "./shared-abc.js";\n${filler((react * 3) / 4)}`,
				);
				writeFileSync(
					join(dir, "forgeframe.global.js"),
					filler((global * 3) / 4),
				);
				const result = spawnSync(
					process.execPath,
					[resolve(packageRoot, "scripts/check-bundle-size.mjs"), dir],
					{ encoding: "utf8" },
				);
				expect(result.error).toBeUndefined();
				expect(result.status).toBe(failing.length === 0 ? 0 : 1);
				for (const entry of failing) {
					expect(result.stderr).toContain(
						`${entry} exceeds its raw and gzip budget`,
					);
				}
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		},
	);

	it.each([
		{
			create: 30,
			initHost: 1,
			failing: [
				"create and prop (embedding page)",
				"create and three prop types",
			],
		},
		{ create: 1, initHost: 20, failing: ["initHost only (widget page)"] },
	])(
		"should check what each page downloads ($failing)",
		({ create, initHost, failing }) => {
			const dir = mkdtempSync(join(tmpdir(), "forgeframe-size-"));
			try {
				const filler = (kilobytes: number) =>
					randomBytes(kilobytes * 1000).toString("base64");
				writeFileSync(
					join(dir, "forgeframe.js"),
					`export const create="${filler(create)}",prop=1,initHost="${filler(initHost)}";`,
				);
				writeFileSync(join(dir, "react.js"), "export const a=1;");
				writeFileSync(join(dir, "forgeframe.global.js"), "");
				const result = spawnSync(
					process.execPath,
					[resolve(packageRoot, "scripts/check-bundle-size.mjs"), dir],
					{ encoding: "utf8" },
				);
				expect(result.error).toBeUndefined();
				expect(result.status).toBe(1);
				expect(result.stderr.trim().split("\n")).toEqual(
					failing.map((page) => `${page} exceeds its gzip budget`),
				);
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		},
	);

	it.each([
		{ version: "2.0.0", refType: "tag", matching: true, succeeds: true },
		{ version: "2.0.0-beta.1", refType: "tag", matching: true, succeeds: true },
		{ version: "2.0.0", refType: "tag", matching: false, succeeds: false },
		{ version: "2.0.0", refType: "branch", matching: true, succeeds: false },
	])(
		"should validate release refs: $version, $refType, matching version $matching",
		({ version, refType, matching, succeeds }) => {
			const result = runReleaseScript("check-release-tag.mjs", version, {
				GITHUB_REF_TYPE: refType,
				GITHUB_REF_NAME: matching ? `v${version}` : `v${version}-wrong`,
			});
			expect(result.error).toBeUndefined();
			expect(result.status).toBe(succeeds ? 0 : 1);
			if (!succeeds) {
				expect(result.stderr).toContain(
					`Release must run from tag v${version}`,
				);
			}
		},
	);

	it.each([
		{ version: "2.0.0", tag: "latest" },
		{ version: "2.0.1", tag: "latest" },
		{ version: "2.0.0-beta.1", tag: "next" },
		{ version: "2.1.0-rc.0", tag: "next" },
	])("should choose the npm dist-tag $tag for $version", ({ version, tag }) => {
		const result = runReleaseScript("release-dist-tag.mjs", version);
		expect(result.error).toBeUndefined();
		expect(result.status).toBe(0);
		expect(result.stdout).toBe(`tag=${tag}\n`);
	});

	it("should publish with the chosen dist-tag and mark pre-releases on GitHub", () => {
		const workflow = readText(
			resolve(repoRoot, ".github/workflows/release.yml"),
		);
		expect(workflow).toContain(
			'node packages/forgeframe/scripts/release-dist-tag.mjs >> "$GITHUB_OUTPUT"',
		);
		// GitHub Actions expressions, built so they are not read as template placeholders.
		const expression = (body: string) => `\${{ ${body} }}`;
		expect(workflow).toContain(
			`npm publish ./release/*.tgz --provenance --tag ${expression("needs.verify.outputs.dist-tag")}`,
		);
		expect(workflow).toContain(
			`prerelease: ${expression("needs.verify.outputs.dist-tag == 'next'")}`,
		);
	});

	it("should give only the publish job the npm identity and only the release job write access", () => {
		const workflow = readText(
			resolve(repoRoot, ".github/workflows/release.yml"),
		);
		const job = (name: string) =>
			workflow
				.split(/\n {2}(?=[a-z-]+:\n)/)
				.find((block) => block.startsWith(`${name}:`)) ?? "";
		expect(job("verify")).toContain("npm run release:check");
		// npm pack fails with ENOENT when the destination does not exist.
		expect(job("verify")).toContain(
			"mkdir -p release && npm pack -w forgeframe --pack-destination release",
		);
		expect(job("verify")).not.toContain("permissions:");
		expect(job("publish")).toContain("id-token: write");
		expect(job("publish")).not.toContain("contents: write");
		expect(job("github-release")).toContain("contents: write");
		expect(job("github-release")).not.toContain("id-token");
		expect(workflow.match(/id-token: write/g)).toHaveLength(1);
	});

	it.each(["release.yml", "test.yml"])(
		"should pin every action in %s to a commit and keep browser failure reports",
		(name) => {
			const workflow = readText(resolve(repoRoot, ".github/workflows", name));
			const refs = [...workflow.matchAll(/uses: [^@\s]+@(\S+)/g)].map(
				([, ref]) => ref,
			);
			expect(refs).not.toHaveLength(0);
			for (const ref of refs) expect(ref).toMatch(/^[0-9a-f]{40}$/);
			expect(workflow).toContain("name: playwright-report");
			expect(workflow).toContain("packages/forgeframe/playwright-report");
			expect(workflow).toContain("packages/forgeframe/test-results");
		},
	);
});
