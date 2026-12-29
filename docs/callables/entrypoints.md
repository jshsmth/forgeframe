---
name: callables/entrypoints
title: Entry point and type modules
desc: Boundary tests for the package entry points, constants, errors, events, and type modules.
tags: []
sources: []
created: 2026-10-27T21:30:00Z
updated: 2026-12-29T08:06:17Z
---

# Entry point and type modules

Covers the modules at the root of `src/`, plus `events/` and `types/`. No function here is deliberately mixed. [Events](../architecture/lifecycle.md#events) and [Errors](../architecture/ownership.md#errors) hold the rules that span files, and rules about a single function are in its TSDoc.

## Tests

Run the [contract](_index.md#evidence-contract) group, except for these modules:

| Module | Run |
| --- | --- |
| `errors.ts` | [naming-and-errors.test](../../packages/forgeframe/tests/integration/naming-and-errors.test.ts), [messaging](_index.md#evidence-messaging), [contract](_index.md#evidence-contract) |
| `events/emitter.ts` | [consumer](_index.md#evidence-consumer), [host](_index.md#evidence-host) |
| `react.ts` | [react](_index.md#evidence-react), [contract](_index.md#evidence-contract) |
