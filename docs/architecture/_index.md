---
name: architecture
title: ForgeFrame architecture
desc: Consumer and host state ownership, transport contracts, and lifecycle flows.
tags: []
sources: []
created: 2026-10-01T01:55:30Z
updated: 2026-12-31T11:00:23Z
---

# ForgeFrame architecture

[[_index|..]]

[[architecture/design-rules|design-rules]]: IOSP design rules for operations, integrations, and policy placement.

[[architecture/lifecycle|lifecycle]]: Close and teardown order, deregistration, and event subscription and dispatch rules.

[[architecture/messages|messages]]: Message admission, request handling, and the function bridge's identity, capacity, and codec rules.

[[architecture/ownership|ownership]]: Each subsystem's entry points and the state and work it owns.

[[architecture/props-pipeline|props-pipeline]]: The serialized props update sequence, from patch merge to host delivery and notification.

[[architecture/react|react]]: The React wrapper's effect order, instanceRef handle, and commit synchronization.

[[architecture/render-bootstrap|render-bootstrap]]: The render sequence, verified host bootstrap, loading, and visibility.

[[architecture/serialization|serialization]]: Cross-realm values, JSON conversion, caller-data snapshots, and event payload types.

***

ForgeFrame has two runtimes. The **consumer** is the outer embedding app, and the **host** is the embedded iframe or popup.

The package has two public entrypoints, with named exports only:

- `packages/forgeframe/src/index.ts` (`forgeframe`), which contains no React code;
- `packages/forgeframe/src/react.ts` (`forgeframe/react`), the React adapter.

One library build emits both. Modules the entrypoints share, such as the component registry and `ForgeFrameError`, are emitted once in a shared chunk and exist once per page. The `prop.*` builders get a file of their own, `prop.js`, which `forgeframe.js` re-exports as the `prop` namespace, so a customer's bundler leaves out the builders that a page does not use.

A second build, `vite.config.global.ts`, emits the root exports again as a classic script, `forgeframe.global.js`, which sets `window.ForgeFrame`. Its entry, `src/global.ts`, makes `prop` a plain object, because a script is loaded whole. It is a file to serve, not a package entry point. It carries its own copy of every module, so it shares no state with the ES modules on the same page.

Importing either entrypoint starts nothing: a host starts only through `initHost()`. Without browser globals, `isHost()` returns false and a well-formed `initHost()` call returns null; malformed `initHost()` arguments still throw.

Open only the page for the flow you are changing.
