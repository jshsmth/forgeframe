---
name: developing
title: Developing ForgeFrame
desc: Local setup, the playground, wiki maintenance, checks, and the release workflow.
tags: []
sources: []
created: 2026-11-16T03:15:22Z
updated: 2026-12-28T12:45:40Z
---

# Developing ForgeFrame

Repository tooling needs Node.js 22.23.4 or later 22.x, 24.22.1 or later 24.x, or 26.12.1 and newer. These minimums include the October 2026 Node.js security fixes and satisfy jsdom 31. Use Node.js 24 locally; CI also tests on Node.js 22 and 26. Run commands from the repository root:

```bash
npm ci
npm run dev
```

The playground serves the consumer at `https://localhost:5173` and the host at `https://localhost:5174`. Both import the library source, so no library build is needed. HTTPS uses `vite-plugin-mkcert`, which may ask you to trust its local certificate authority on first run.

To run over HTTP without certificates:

```bash
FORGEFRAME_SKIP_MKCERT=1 FORGEFRAME_PLAYGROUND_OPEN=0 npm run dev
```

Then open `http://localhost:5173`. The `/tests` page runs browser scenarios for iframe and popup handshakes, prop updates, callbacks, and lifecycle behavior. `npm run dev:consumer` and `npm run dev:host` start the two servers separately; set `VITE_HOST_URL` when the host runs at another address.

### Company demo

The **Company demo** button opens `/company`, a fictional invoice portal (Pip Veterinary) that takes payment through a fictional provider (Harbor Pay) on the host's `/payment.html`. Everything is simulated, and there is no backend.

1. Pick one of the three AUD invoices.
2. Choose an outcome: approve at once, or decline the first attempt and approve the retry.
3. Pay in a modal iframe or a popup with the prepared demo card details. Closing the payment window leaves the invoice unpaid.
4. Select **Technical** to see the origins, live props, lifecycle events, callbacks and source of the running app. **Experience** returns to the payment journey.
5. Select **Reset demo**, or refresh the page, to restore the sample invoices.

The [playground architecture page](architecture/playground.md) describes how the demo is built.

### Custom deployment

Set `VITE_HOST_URL` in the consumer build and `VITE_CONSUMER_URL` in the host build. The payment host allows only that consumer origin. The diagnostic host allows it and its own origin, for nested components. By default `VITE_CONSUMER_URL` allows port 5173 on localhost with the host page's protocol. Consumer builds generate a static `/company/index.html`; host builds include `/payment.html`.

## Architecture and Ownership

The [architecture guide](architecture/_index.md) covers state ownership and the render/bootstrap, props, callback, and React flows. The [callable reference](callables/_index.md) classifies runtime responsibilities and links their boundary tests.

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
| `npm run typecheck` | Library source, compile-time API contracts, test and playground types, and the Vite, Vitest, and Playwright configs |
| `npm run test:run` | Unit and integration tests in jsdom, plus Node-specific suites |
| `npm run test:coverage` | The same tests with coverage thresholds enforced |
| `npm run test:browser` | Cross-origin iframe and popup regressions in Chromium, Firefox, and WebKit |
| `npm run build && npm run typecheck:package` | ESM output and both entries' emitted declarations under NodeNext resolution |
| `npm run size` | Raw and gzipped size of each published entry against its budgets; run after `npm run build` |
| `npm run build:playground` | Consumer and host production builds |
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

jsdom tests do not replace browser testing of cross-origin navigation, popup blockers, or visual behavior. WebKit covers the Safari engine, not physical Safari or devices.

CI runs each engine in its own job, on Node 24 in the Playwright container image, which ships the browsers and their system libraries. When you update `@playwright/test`, change the image tag in `.github/workflows/test.yml` to the same version.

In CI, a failed browser test gets one retry. A test that passes only on retry still fails the run. The `playwright-report-<engine>` artifact holds a trace and screenshots for every failed attempt. It holds a video of the retry only, which may have passed.

### Package check

`npm run test:package` packs the built library, installs it in an isolated project, and checks:

- ESM imports of both entries, and `require()` through the `default` condition.
- NodeNext consumer types. The root types are checked before React is installed, and again with TypeScript 5.0, which the check downloads.
- Every TypeScript example in the README and the wiki pages, except the v1 migration guide. Put `<!-- readme-check: skip -->` on the line before a block that is not meant to compile.

### Bundle size

Each entry (`forgeframe` and `forgeframe/react`) is measured with the shared chunks it imports. The budgets are in `packages/forgeframe/scripts/check-bundle-size.mjs`; raise one only in the change that needs the extra bytes, and say why in its description.

### TypeScript and Biome

`npm ci` installs the pinned TypeScript 7 and Biome, and the npm scripts run those local copies. In VS Code, use the Biome extension (`biomejs.biome`) and the TypeScript 7 language service (`TypeScriptTeam.native-preview`); in other editors, use their Biome and TypeScript 7 LSP integrations. Consumers of the package do not need TypeScript 7.

- **Strictness:** TypeScript runs in strict mode with `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, and `noImplicitReturns`, and checks library declarations.
- **Public types:** the library sets `isolatedDeclarations`, so write out every exported type. Its published declarations then cannot change by accident. The compile-time API contracts also run without `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes`, so the public types work under both settings.
- **Biome:** it uses the default formatting and recommended lint rules, and fails on warnings. It skips generated builds, coverage, `package-lock.json` and `skills-lock.json`. It leaves Markdown unformatted so it cannot rewrite the wiki's `***` and `[[` syntax.
- **Suppressions:** add a `biome-ignore`, with its reason, only where the code must break a rule. Use `@ts-expect-error` only where a test asserts that the types reject an input.
- **Guards:** tests and playground bindings use explicit value guards, so a missing fixture or element fails instead of silently skipping an assertion or action.

### Generated files

- **Package README:** the library build copies the root `README.md` to `packages/forgeframe/README.md` for npm. Edit the root file, run `npm run build`, and commit the refreshed copy.
- **Declarations:** TypeScript generates the files under `dist/`, and `scripts/fix-dts-imports.mjs` adjusts them for NodeNext consumers. Do not edit them by hand.

The root README is the front page, and the reference guides are the wiki pages under `docs/guide/`; each topic has one home. Link from the README into `docs/` with absolute GitHub URLs, because the README is also the npm page.

## Release Workflow

Version preparation and publication are separate. The Release workflow publishes from CI through [npm trusted publishing](https://docs.npmjs.com/trusted-publishers), so no npm token is stored and the package gets a provenance attestation.

1. Run `npm run version:patch`, `version:minor`, or `version:major` to update workspace metadata and the lockfile only. For an explicit version, use `npm version 2.0.1 -w forgeframe --no-git-tag-version`. These commands do not commit, tag, publish, or push.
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
