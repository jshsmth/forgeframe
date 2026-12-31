---
name: architecture/ownership
title: Subsystem state ownership
desc: Each subsystem's entry points and the state and work it owns.
tags: []
sources: []
created: 2026-10-01T01:55:30Z
updated: 2026-12-31T06:03:48Z
---

# Subsystem state ownership

Paths are relative to `packages/forgeframe/src`. The table shows where each kind of state lives; the sections below it hold the rules that are easy to break.

| Subsystem | Entry points | Owned state and work |
| --- | --- | --- |
| Component definitions | `core/component.ts` | Declaration checks, the registered options, factories, and each factory's instances. The registry and the instance index own their maps. |
| Consumer lifecycle | `core/consumer.ts` | Options, lifecycle flags, render task, events, exports, and cleanup coordination. |
| Consumer props | `core/consumer/props-pipeline.ts`, `core/consumer/prop-update.ts` | Raw and normalized snapshots, deferred normalization failures, the update queue, and the render hold. `prop-update.ts` holds the pure policy: which keys to normalize and recheck, and the delivery origin. |
| Consumer rendering | `core/consumer/renderer.ts`, `render/` | Container, owned wrapper, iframe, and prerender element. `render/` implements browser effects and templates; `popup-layout.ts` calculates geometry and polling backoff from supplied data. |
| Consumer transport | `core/consumer/transport.ts` | Host window, opened and verified origins, the trusted static URL origin, bootstrap session, pending initialization, messenger, prop function bridge, and peer relay bridge. |
| Host lifecycle | `core/host/bootstrap.ts`, `core/host/component.ts` | The single active host, its identity, consumer window and messaging origin, readiness, deferred INIT, and destruction. `init-host-arguments.ts` checks `initHost()` arguments; only the `autoResize` selector check reads the document. |
| Host props | `core/host/props-runtime.ts` | Consumer snapshot, live props object, pending bootstrap props, and subscribers. |
| Host security | `core/host/security.ts`, `core/host/consumer-origin-policy.ts` | `security.ts` reads the browser's origin evidence. `consumer-origin-policy.ts` decides trust from it and reads no browser globals. |
| Host transport | `core/host/transport.ts`, `core/host/peer-instances-options.ts` | The one-time INIT send, session ID, outbound export queue, messenger, export bridge, and peer-call bridge. `peer-instances-options.ts` checks `getPeerInstances()` options before a request is sent. |
| Messaging | `communication/messenger.ts`, `communication/protocol.ts` | Trusted matchers, pending requests, message handlers, and listener lifetime. `protocol.ts` owns envelopes and encoding. |
| Errors that cross | `communication/wire-error.ts` | None. What an error carries to the other window, and how it is rebuilt there. |
| Received requests | `communication/received-requests.ts` | The newest request number of each document a window showed, its running requests, and its last answers. |
| Function bridge | `communication/bridge.ts` | Local callable IDs, remote wrappers, capacity, and serialization batches. |
| Functions in calls | `communication/call-functions.ts` | The functions each window keeps for the other between a call and their collection, with their counts and the pending release message. |
| Value codec | `communication/value-codec.ts` | The recursive codec for props, exports, and call arguments and results. |
| Props and schemas | `props/normalize.ts`, `props/exports.ts`, `props/prop/`, `props/definition-checks.ts` | Normalization, the unchanged-output check for props and exports, the delivery policy, the `prop.*` builders, issue paths, and the declaration checks that `create()` and `initHost()` share. Only compiled definitions are cached. |
| React adapter | `react.ts` (`forgeframe/react`), `drivers/react.ts` | Hook and ref ordering, the refs, and React render state. `drivers/react/lifecycle.ts` coordinates a mounted instance and its `instanceRef` handle; `drivers/react/prop-sync.ts` owns the commit queue. |
| Supporting operations | `window/`, `utils/`, `events/` | Window adapters and `window.name` metadata, dimensions, origin matching and validation (`utils/origin-pattern.ts`), the opaque-origin check (`utils/origin.ts`), JSON encoding (`utils/json.ts`), wire values, promises and cleanup, IDs, and event subscriptions. |
| Errors | `errors.ts` | `ForgeFrameError`, the `ForgeFrameErrorCode` union, and the one check for a code. |

## Component definitions

- **Types.** `create()` has one inference-only signature. Props, factory input, and exports come from the `props` and `exports` schemas, and the factory's argument is required exactly when a key of the inferred input is.
- **Checks.** Every declaration error is `VALIDATION`, apart from a static `url` outside `hostOrigins` (`ORIGIN_REJECTED`). The `context` option and the `render()` argument share one rule (`core/render-context.ts`). Origin matchers that could never match are rejected: blank strings, entries without a scheme, with a path, query or fragment, or not in the form browsers report, and any `*` other than a leading host label. An empty array is rejected too, except for `consumerOrigins`. Removed or renamed options (`allowedConsumerDomains`, `eligible`, `children`, `peerDomains`, `domain`, `timeout`, `defaultContext`) throw an error that names the replacement.
- **Copies.** `create()` keeps its own copy of the options, the `hostOrigins` and `peers` lists, and each wrapped prop definition with its `deliverTo` list. Later changes to the caller's objects cannot bypass validation or widen trust.
- **Instances.** `Component.instances` returns a new frozen snapshot on each read, so callers cannot desynchronize the factory's list from the global index. `closeAll()` closes every indexed instance concurrently and, if any fail, rejects with an `AggregateError` after all of them settle.
- **No host start.** Defining a component never starts or configures a host, and the module does not import the host runtime. `initHost(Component, ...)` reads the factory's tag, definitions, and `exports` schema from the registry.

## Origins and trust

- **Static URLs.** Without `hostOrigins`, the consumer trusts its static URL's origin. The transport keeps that origin through teardown, so it always mirrors the messenger's trust.
- **Consumer allowlist.** Every `initHost()` form requires `consumerOrigins` and validates it before use. A missing allowlist, or an empty or blank string, throws instead of trusting every consumer. `'*'` is the explicit opt-in, and the host still binds the exact verified HTTP(S) origin.
- **No consumer.** A window without a parent or opener has no consumer, so `initHost()` returns `null`.
- **Opaque origins.** A messenger never trusts an opaque (`"null"`) origin, its own or a sender's, even under `'*'`.
- **Targets.** Requests go only to the origin of an absolute URL. `"*"`, `"/"`, other strings, and opaque-origin URLs are rejected before posting.
- **Listening.** A consumer's messenger listens only once host content opens.

## Host handle

Callers reach the host runtime only through the frozen `Host` handle: `ready`, `uid`, `tag`, `consumerOrigin`, `getConsumerWindow()`, the host controls, `onProps()`, `init()`, `destroy()`, `on()`, and `once()`. `ready` resolves to the consumer's props alone. Because the controls are not on the props, only `then` and `children` are reserved prop names (`core/host/reserved-props.ts`).

## React adapter

The adapter imports React directly, as an optional peer dependency. `createReactComponent` accepts one component without reserved wrapper prop names, and names the wrapper `ForgeFrame(<tag>)`.

## Errors

Every error ForgeFrame raises is a `ForgeFrameError`, except the `AggregateError` that `closeAll()` rejects with. A failure inside a remote callback reaches the caller as a plain `Error` with the [name and code](messages.md#requests-and-responses) as `cause`. Other errors from application code pass through, except where a rule wraps them, such as a component `validate` failure (`VALIDATION`). `normalizeError()` keeps a non-`Error` thrown value as `cause`.
