# Contributing to ForgeFrame

Thanks for helping improve ForgeFrame. Report security issues privately as
described in [SECURITY.md](SECURITY.md), not in public issues.

## Before you start

- Open an issue to discuss behavior changes before sending a large pull request.
- Read [Developing ForgeFrame](docs/developing.md) for setup, the
  playground, and the project wiki. The [architecture guide](docs/architecture/_index.md)
  and [test index](packages/forgeframe/tests/README.md) explain where code and
  tests belong.

## Making a change

- Keep public types, wire formats, origin checks, and cleanup ordering stable
  unless the change is intended; describe any intended change in the pull request.
- Add a regression test at the public boundary for behavior changes.
- Edit the front page in the root `README.md`, then run `npm run build` and commit
  the copy it writes to `packages/forgeframe/README.md`. Reference topics live on
  their page under `docs/guide/`.

## Checks

Run these from the repository root before opening a pull request:

```bash
npm run lint
```

```bash
npm run typecheck
```

```bash
npm run test:coverage
```

For cross-window, popup, or React lifecycle changes, also run
`npm run test:browser`, which needs the engines from
`npx playwright install chromium firefox webkit`. For documentation changes,
run `npm run docs:check`. Before a release, or to run everything CI checks
except the browser suite and the wiki, run `npm run release:check`.

Pull requests run the Test workflow (tests, builds and package checks on Node
22, 24 and 26; types, lint, bundle size and audit on Node 24; and the browser
suite) and the Documentation workflow. Every job must pass before merging.
