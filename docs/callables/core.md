---
name: callables/core
title: Core component callables
desc: Deliberately mixed helpers and boundary tests for component definitions, the registry, and the instance index.
tags: []
sources: []
created: 2026-10-27T21:30:00Z
updated: 2026-12-29T08:06:17Z
---

# Core component callables

Covers `core/component.ts`, `core/component-registry.ts`, `core/component-instance-index.ts`, and `core/render-context.ts`. [Component definitions](../architecture/ownership.md#component-definitions) holds the rules that span files, and rules about a single function are in its TSDoc. The [index](_index.md) defines *mixed* and lists the test groups.

## Deliberately mixed

| Function | Why it is not split |
| --- | --- |
| `create`: `component`, `untrackInstance` | Adding an instance to the factory's set and to the global index is one ownership step. Removal is its mirror. |
| `validateComponentOptions` | It sequences the declaration checks. Its own two rules, the `context` check and the duplicate tag, are one call and one lookup. |
| `assertComponentMatchers` | The rule for a boolean `peers` applies to this option only, and is one type check. |
| `assertExportsSchema` | It is a shared predicate and the one throw it guards. |

## Tests

Run the [consumer](_index.md#evidence-consumer) group.
