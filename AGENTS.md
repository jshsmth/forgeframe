# ForgeFrame Agent Guide

ForgeFrame provides cross-domain iframe and popup integrations. Keep changes
focused and preserve public behavior unless the task explicitly changes it.

## Find the relevant context

Project knowledge lives in the Plasma Wiki under `docs/`. Run
`wiki map --path docs`, or read [docs/_index.md](docs/_index.md) if the CLI is
unavailable. Open only the pages the task needs with `wiki search --path docs`
and `wiki read --path docs`; use `wiki match --path docs` for regex searches.

- Public API overview and quick start: [README.md](README.md). Usage reference
  (props, host API, templates, React, security, TypeScript, migration):
  [user guide](docs/guide/_index.md).
- Setup, checks, and release commands: [docs/developing.md](docs/developing.md).
- Subsystem changes, state ownership, and lifecycle ordering:
  [architecture](docs/architecture/_index.md).
- IOSP review, or which tests to run for an area:
  [callable reference](docs/callables/_index.md). Its pages say why some
  functions stay mixed. Update a page only when a reason, constraint, or
  test map changes.
- Test selection and fixture conventions:
  [test index](packages/forgeframe/tests/README.md).

Library code lives in `packages/forgeframe/src`; a small two-origin page for
trying changes by hand lives in `dev`. Use npm workspaces and the pinned tools from `npm ci`.
Look up additional commands in the root `package.json` rather than duplicating
them here.

## Preserve the contracts

- Preserve public types, wire formats, errors, origin/source checks, sandbox behavior,
  callback identity, cancellation, acknowledgement, and cleanup ordering.
- Keep state with its existing runtime. Pass browser observations into pure
  policy; give changed callables one cohesive operation or an explicit sequence
  of named operations. Keep recursive algorithms and useful local helpers together.
- Keep types explicit at API boundaries. Use TSDoc for TypeScript API
  documentation and Standard Schema for schema
  interoperability. Add regression coverage at the appropriate public boundary
  when behavior changes; preserve coverage thresholds.
- Local test fixtures and dev servers are disposable validation surfaces.
  Run and repair task-related checks as part of the authorized work.

## Validate and finish

For code changes, run `npm run lint`, `npm run typecheck`, and the affected
tests. Use `npm run test:coverage` for the full unit/integration suite; it also
runs the tests, so a second full test run is unnecessary. For cross-window or
React lifecycle changes, run `npm run test:browser` across all three engines.
For release preparation, run `npm run release:check` and the browser suite.
Report local results and hosted CI separately; publish or announce only when
the user requests it.

Start a job that takes minutes (the browser suite, a mutation run) in the
background and act on its completion notice. Do not hold a turn open with a
`sleep` loop that polls its log: nothing else, including a user message, gets
handled until the loop returns.

For documentation changes, validate links and run `npm run docs:check`.
Edit the root README and run `npm run build` to refresh the package README
mirror. Reference topics live on their `docs/guide/` page, not in the README;
README links into `docs/` are absolute GitHub URLs. After a build,
`npm run test:package` compiles the README and wiki examples. Build outputs,
declarations, coverage, and generated wiki surfaces belong to their generators.

## Maintain the wiki

Keep current architecture knowledge on the existing topic pages. Put a rule
about a single function in its TSDoc or a comment, not on a page.
Author page bodies and descriptive metadata; let `wiki update --path docs` own
`name`, timestamps, headings, and index link blocks above `***`. After changing
pages or their locations, run `npm run docs:update`, then `npm run docs:check`.
Rename with `git mv` and fix authored links. Setup and the pinned CLI version
are documented in the **Project Wiki** section of
[docs/developing.md](docs/developing.md). This repo uses the CLI
and Markdown directly; it needs no Obsidian configuration or executable wiki hooks.
