---
name: callables/react
title: React driver callables
desc: Deliberately mixed helpers and boundary tests for the React adapter.
tags: []
sources: []
created: 2026-10-27T21:30:00Z
updated: 2026-12-29T08:06:17Z
---

# React driver callables

Covers `drivers/`. [React commit flow](../architecture/react.md) holds the effect order, the `instanceRef` rules, and the retry rules. Rules about a single function are in its TSDoc. The [index](_index.md) defines *mixed* and lists the test groups.

## Deliberately mixed

| Function | Why it is not split |
| --- | --- |
| `publishHandle`, `unpublishHandle` | Each is one transition of the published handle. Splitting it would separate the state write from the ref write it records. |
| `retargetHandle` | It clears the old ref and fills the new one around the one `target` write they depend on. |
| `mountReactInstance` callbacks | Their single state writes record how far the sequence has got. |
| `enqueuePropSnapshot` | One comparison chooses between a retry flag and a new entry. Keeping both here shows how equal commits behave. |
| `createContainerRefCache` | The memo is the operation, and the factory call is what it memoizes. |
| `assertWrappableComponent` | It reads the registry once and applies two short rules. A separate lookup would only pass the options through. |
| `reportReactError` | One branch chooses between `onError` and `console.error`. |

## Tests

Run the [react](_index.md#evidence-react) group.
