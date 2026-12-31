---
name: developing
title: Developing ForgeFrame
desc: Local setup, the dev page, wiki maintenance, checks, and the release workflow.
tags: []
sources: []
created: 2026-11-16T03:15:22Z
updated: 2026-12-31T20:21:51Z
---

# Developing ForgeFrame

Repository tooling needs Node.js 22.23.4 or later 22.x, 24.22.1 or later 24.x, or 26.12.1 and newer. These minimums include the October 2026 Node.js security fixes and satisfy jsdom 31. Use Node.js 24 locally; CI also tests on Node.js 22 and 26. Run commands from the repository root:

```bash
npm ci
npm run dev
```

Then open `http://localhost:5173`, a small page for trying changes by hand. It opens a widget from `http://localhost:5174` in an iframe or a popup, updates a prop, calls a callback, and logs the lifecycle events. The two ports are separate origins, so messages pass the real origin checks. Both sides import the library source, so no library build is needed.

The files are in `dev/`; edit them to try something else. The [ForgeFrame website](https://forgeframe--encrypted.kody.run/) has the full demo, and its source is outside this repository.

## Project Wiki

Project documentation lives in the [wiki](_index.md): user guides under [guide](guide/_index.md), contributor knowledge under [architecture](architecture/_index.md) and [callables](callables/_index.md). [Plasma Wiki](https://docs.plasma.ai/wiki/guide/index.html) generates the page metadata and index navigation. The pages are plain Markdown, so you can read them without the CLI.

### Set up

Install Python 3.11 or newer, then the pinned CLI:

```bash
uv tool install plasma-wiki==1.11.0
```

`pipx install plasma-wiki==1.11.0` works too. Then register the merge driver, once per clone:

```bash
npm run docs:setup
```

The driver merges the generated index links and `updated:` timestamps, so branches that edit different parts of a page do not conflict. Without the CLI on `PATH` it falls back to git's text merge. Use this script instead of `wiki config`, which also installs Obsidian files this repo does not use.

### Read

| Command | Use |
|---------|-----|
| `wiki map --path docs` | List every page with its description |
| `wiki search --path docs "callback"` | Rank the pages about a topic |
| `wiki match --path docs "initHost\("` | Find lines by regular expression |
| `wiki read architecture/messages --path docs` | Print one page |

### Edit

1. Edit the page body, or its `title` and `desc`. A `desc` is one sentence ending in a period. The CLI owns `name`, the timestamps, the top heading, and the index links above `***`; index prose goes below that line.
2. Link pages with relative Markdown links, which also work on GitHub. `wiki lint` does not check those links, so check them yourself after renaming a page or heading.
3. Run `npm run docs:update`, then `npm run docs:check`, before committing. Run `npm run docs:update` after a merge too.

The Documentation workflow runs `docs:check` with the same pinned version and fails on stale indexes or lint issues. To upgrade, change the version in `scripts/check-wiki.mjs`, `.github/workflows/docs.yml` and this page together. Images in `docs/assets` are excluded from indexing.

## Checks

[CONTRIBUTING.md](../CONTRIBUTING.md#checks) lists the checks to run before a pull request. These are all the commands:

| Command | What it checks |
|---------|----------------|
| `npm run lint` | Biome lint, formatting, and import checks across source and supported configuration files |
| `npm run lint:fix` | Apply Biome formatting, import organization, and safe lint fixes |
| `npm run format` / `npm run format:check` | Write / check Biome formatting |
| `npm run check:ci` | Non-writing Biome checks for CI |
| `npm run docs:check` | Pinned Plasma Wiki version, generated-index freshness, and wiki lint |
| `npm run docs:update` | Regenerate wiki metadata and indexes after documentation edits |
| `npm run typecheck` | Library source, compile-time API contracts, test and dev page types, and the Vite, Vitest, and Playwright configs |
| `npm run test:run` | Unit and integration tests in jsdom, plus Node-specific suites |
| `npm run test:coverage` | The same tests with coverage thresholds enforced |
| `npm run test:browser` | Cross-origin iframe and popup regressions in Chromium, Firefox, and WebKit |
| `npm run build && npm run typecheck:package` | ESM output and both entries' emitted declarations under NodeNext resolution |
| `npm run size` | Raw and gzipped size of each published entry and the classic script against their budgets; run after `npm run build` |
| `npm run test:package` | The packed library installed in an isolated project, and the documentation examples; run after `npm run build` |
| `npm run release:check` | Lint, types, tests once with coverage, builds, bundle size, dependency audit, and installed-package checks; does not publish |

`npm audit` needs registry access. If the audit service fails, the release check is incomplete even when the local checks pass.

See the [test index](../packages/forgeframe/tests/README.md) for suite selection and single-file commands.

### Browser tests

Install the engines once, and again after `@playwright/test` changes:

```bash
npx playwright install chromium firefox webkit
npm run test:browser
```

The test index covers [what each browser suite checks, its fixtures and the CI jobs](../packages/forgeframe/tests/README.md#browser-tests-browser).

### Package check

The test index lists [what `npm run test:package` checks, and how to write documentation examples that pass it](../packages/forgeframe/tests/README.md#package-check).

### Bundle size

Each entry (`forgeframe` and `forgeframe/react`) is measured with the shared chunks it imports, and so is the classic script `forgeframe.global.js`. More budgets cover what a customer's page downloads, minified and gzipped: a widget page that imports only `initHost`, an embedding page that imports `create` and `prop`, and one that uses three prop types. They fail when code reaches a page that does not use it. The budgets are about 2% above the sizes and are in `packages/forgeframe/scripts/check-bundle-size.mjs`; raise one only in the change that needs the extra bytes, and say why in its description.

To see what customers download, compare versions with the same bundler. This builds each version, bundles pages that import different parts of it, and reports gzip and brotli:

```bash
node packages/forgeframe/scripts/measure-bundles.mjs 3.0.0=npm:forgeframe@3.0.0 main=git:main new=packages/forgeframe
```

Add `--modules` for the bytes of each source module in each bundle. It takes about 20 seconds and is not part of CI.

The build shortens the property names in `packages/forgeframe/internal-names.ts`, which only ForgeFrame's own code reads. Prefer a `#private` member, which needs no entry. A unit test keeps public names, wire names and names that another copy of ForgeFrame reads off the list.

### Props benchmark

Run this after a change to the validation in `src/props`, with the version to compare against first:

```bash
node packages/forgeframe/bench/run.mjs base=git:main new=packages/forgeframe
```

It compares outputs, identity, errors, and side effects on 40,000 seeded cases and a list of edge cases, then reports latency and allocated memory. It fails when any behavior differs; set `VERBOSE=1` to print the differences. It takes about half a minute and is not part of CI.

### Natural size benchmark

Run these after a change to `src/core/host/content-size.ts`, with the version to compare against first. They need the three browsers of the browser tests:

```bash
cd packages/forgeframe/bench/content-size
node --no-warnings run.mjs check base=git:main new=../../../..
node --no-warnings run.mjs bench base=git:main new=../../../..
node --no-warnings run.mjs mutants base=git:main new=../../../..
```

- **`check`** runs the versions on the same pages, seeded and handwritten, and compares the measured size and everything the page can notice: scroll positions, animations, events, inline styles, observers and listeners. It fails when a version differs. A version may disturb the page less than the baseline; those pages count as calmer. Browsers lay out some pages in one of two ways, so a page that differs runs again up to 20 times, and counts as chance unless the version differs more often than a copy of the baseline.
- **`bench`** times every workload in each browser. Run it with nothing beside it.
- **`mutants`** plants bugs in the version named second and fails when the pages do not notice one.

The comment in `run.mjs` lists the settings, such as `ENGINES=webkit`, `SEEDS=50` and `PAGE="seed 12"` for one page. None of them is part of CI.

### Wire codec benchmark

Run this after a change to `communication/value-codec.ts`, `utils/wire-value.ts` or the realm checks they use:

```bash
node packages/forgeframe/bench/run-wire.mjs base=git:main new=packages/forgeframe
```

It sends about 125,000 generated values and 80,000 random ones through both versions: every kind of value in every position, with and without a schema, in pages that patched or froze built-ins, and every pair of kinds. It compares the message text, the error and its causes, each read that the page can see, the function registrations, and what each version decodes from the other's message. Then it reports latency and allocated memory. Nothing else should run meanwhile; it takes two to three minutes for each version. CI runs a small part of the same comparison against `tests/reference-wire-codec.ts`, in jsdom and in each browser.

Add `--browsers` to measure the latency in Chromium, Firefox and WebKit instead. Each engine gains differently from the same change. It takes about five minutes for two versions:

```bash
node packages/forgeframe/bench/run-wire.mjs --browsers base=git:main new=packages/forgeframe
```

Two rules keep such a change honest. Add the case first when a review finds an input that the generator lacks. Plant a bug in the new code and see that the comparison fails.

### TypeScript and Biome

`npm ci` installs the pinned TypeScript 7 and Biome, and the npm scripts run those local copies. In VS Code, use the Biome extension (`biomejs.biome`) and the TypeScript 7 language service (`TypeScriptTeam.native-preview`); in other editors, use their Biome and TypeScript 7 LSP integrations. Consumers of the package do not need TypeScript 7.

- **Strictness:** TypeScript runs in strict mode with `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, and `noImplicitReturns`, and checks library declarations.
- **Public types:** the library sets `isolatedDeclarations`, so write out every exported type. Its published declarations then cannot change by accident. The compile-time API contracts also run without `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`, so the public types work under both settings.
- **Biome:** it uses the default formatting and recommended lint rules, and fails on warnings. It skips generated builds, coverage and `package-lock.json`. It leaves Markdown unformatted so it cannot rewrite the wiki's `***` and `[[` syntax.
- **Suppressions:** add a `biome-ignore`, with its reason, only where the code must break a rule. Use `@ts-expect-error` only where a test asserts that the types reject an input.
- **Guards:** tests and the dev page use explicit value guards, so a missing fixture or element fails instead of silently skipping an assertion or action.

### Generated files

- **Package README:** the library build copies the root `README.md` to `packages/forgeframe/README.md` for npm. Edit the root file, run `npm run build`, and commit the refreshed copy.
- **Declarations:** TypeScript generates the files under `dist/`, and `scripts/fix-dts-imports.mjs` adjusts them for NodeNext consumers. Do not edit them by hand.

The root README is the front page, and the reference guides are the wiki pages under `docs/guide/`; each topic has one home. Link from the README into `docs/` with absolute GitHub URLs, because the README is also the npm page.

## Release Workflow

Version preparation and publication are separate. The Release workflow publishes from CI through [npm trusted publishing](https://docs.npmjs.com/trusted-publishers), so no npm token is stored and the package gets a provenance attestation.

1. Run `npm run version:patch`, `version:minor`, or `version:major` to update workspace metadata and the lockfile only. For an explicit version, use `npm version 2.0.1 -w forgeframe --no-git-tag-version`. These commands do not commit, tag, publish, or push. Then update the pinned versions in the [script tag guide](guide/script-tag.md).
2. Run `npm run release:check` and `npm run test:browser`, and review the changes.
3. Commit the intended release source and metadata, and verify hosted CI for that commit. A release needs both the local checks and hosted CI to pass.
4. Create the matching annotated Git tag, such as `v2.0.1`, on that commit. Keep the working tree clean so the published files match the tagged source.
5. Push the release commit and its specific tag explicitly. The tag starts the Release workflow. To run the workflow manually instead, select the matching tag. Publishing a GitHub release that creates the tag also starts it, and lets you write the notes first.

The Release workflow runs three jobs, each with only the permissions it needs:

| Job | What it does |
|-----|--------------|
| `verify` | Checks that the tag matches the package version, runs `npm run release:check` and the browser suite in all three engines, and packs the package. It has no npm or write access |
| `publish` | Publishes that tarball with `npm publish <tarball> --provenance --tag <dist-tag>`. It is the only job that can authenticate to npm |
| `github-release` | Creates the GitHub release with a generated list of changes. If you already wrote notes on the release, it keeps them and adds the list below |

### Pre-releases

A version with a pre-release component, such as `2.1.0-beta.1`, publishes under the `next` dist-tag, and its GitHub release is marked as a pre-release. `npm install forgeframe` keeps resolving to the latest final version; install a pre-release with `npm install forgeframe@next`. Any other version publishes under `latest`. `packages/forgeframe/scripts/release-dist-tag.mjs` makes that choice.

Moving `next` after a final release (`npm dist-tag add forgeframe@<version> next`) needs the owner's npm login, because trusted publishing authenticates only the workflow's publish.

### Failed releases

- **Nothing reached npm:** fix the problem through a normal pull request, then recreate the tag on the fixed commit or use the next pre-release number.
- **npm published but a later step failed:** do not publish again. Create the GitHub release by hand from the tag. If you rerun `github-release` instead, remove the list of changes it repeats in the notes.
- **The published version is bad:** a version number can never be reused. Publish a fix as a new patch version, and deprecate the bad one if necessary.

### Trusted publishing setup

The workflow can publish only after a one-time setup on npmjs.com: in the `forgeframe` package settings, add a trusted publisher for this GitHub repository with the workflow file `release.yml`. There is no local publish script: every release goes through the workflow, so each published version has provenance and passed the browser suite.
