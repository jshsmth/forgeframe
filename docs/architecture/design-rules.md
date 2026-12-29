---
name: architecture/design-rules
title: Design rules
desc: IOSP design rules for operations, integrations, and policy placement.
tags: []
sources: []
created: 2026-10-01T01:55:30Z
updated: 2026-12-29T08:10:18Z
---

# Design rules

The [callable reference](../callables/_index.md#terms) defines *operation*, *integration*, and *mixed*. A call to a browser, runtime, or schema API does not by itself require extraction. Keep cohesive recursive algorithms and short local adapters together; do not add an interface or wrapper without a useful responsibility.

Pure policy depends on supplied observations and neutral types and helpers. Browser reads and resource effects belong in browser operations or their coordinating runtime. Internal helpers stay inside their subsystem and are not added to root exports. Schema classes are exported as types only, so `prop.*` is their one constructor; they keep their existing members, decomposed with module-level helpers. `CONTEXT` and `EVENT` are internal constants; the public names are the `ContextType` and `EventType` literal unions.

The callable reference also records why some helpers stay mixed and [which tests to run](../callables/_index.md#boundary-tests) for each area. Update it only when a reason, constraint, or test map changes. The [test index](../../packages/forgeframe/tests/README.md) describes each suite. Public contracts are documented in the root README and the [user guide](../guide/_index.md) and enforced by the typecheck suites.
