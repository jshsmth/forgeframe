---
name: callables/react
title: React driver callables
desc: React adapter callables for lifecycle and prop synchronization with their IOSP classifications and boundary tests.
tags: []
sources: []
created: 2026-10-27T21:30:00Z
updated: 2026-12-29T05:44:56Z
---

# React driver callables

Classifications use the legend and evidence groups in the [callable reference index](_index.md). Update an entry when its callable changes, and run the suites its evidence names.

### [drivers/react.ts](../../packages/forgeframe/src/drivers/react.ts)

The wrapper imports React's own APIs; its type parameter is the component, its props come from `InputOf` of the component plus `ReactComponentProps<ExportsOf<C>>`, and its internal mount state uses the untyped `ComponentInstance`. `readReactComponentOptions` accepts at most one options object holding a `renderError` function. `assertWrappableComponent` reads the component's options from the registry once and applies the component rules (a ForgeFrame component, no reserved wrapper prop names, read through the shared `hasOwnDeclaredField` own-field rule as `create()` reads them, so an `undefined` entry counts as omitted), each a `VALIDATION` error; its tag names the wrapper.

`splitWrapperProps` separates the wrapper's own props from the forwarded ones by the one reserved-name list (which also reserves React's `key`), the mount state comes from `createMountState`, and `containerStyle` is the container's presentation policy (default error message or default layout, the caller's `style` winning).

`reportReactError` passes each error to `onError`, or logs it with `console.error` when the wrapper has none, so a reported failure is never silent.

**Hooks and refs.** Hooks are unconditional and keep their order. Hook callbacks coordinate the lifecycle and queue helpers through the mount state ref. The container's ref is a callback created by `createContainerRef` and memoized per forwarded ref by `createContainerRefCache`, so a render React discards cannot replace a committed ref's callback, and React attaches and forwards the element during commit, before layout effects. The callback records the element and forwards it through the lifecycle module's `assignRef`, the one ref writer; a forwarded callback's React 19 cleanup replaces the `null` call on detach.

The prop-sync effect's error observer drops a held update's `CLOSED` rejection while the render has not completed and the error carries the failed render's error as `cause` (`isHeldUpdateCancellation`).

- **O:** `readReactComponentOptions`, `splitWrapperProps`, `containerStyle`, `createContainerRef`.
- **M:** `assertWrappableComponent`, `createContainerRefCache`, `reportReactError`.
- **Retained rationale —** `reportReactError`: one branch chooses between the isolated `onError` call and one `console.error`; a separate logging step would only wrap that call.
- **Retained rationale —** `createContainerRefCache`: the memo is the operation, and calling the `createContainerRef` factory is what it memoizes; its returned lookup callback is the same mix.
- **Retained rationale —** `assertWrappableComponent`: It reads the registry's options once and applies two short component rules to them; a separate lookup step would only pass the options through.
- **I:** `createReactComponent`, `createReactComponent.ForgeFrameComponent`, `createReactComponent.ForgeFrameComponent.callback(mount effect).onError`.
- **O callbacks:** `createReactComponent.ForgeFrameComponent.callback(mount effect).onRendered`, `createReactComponent.ForgeFrameComponent.callback(mount effect).onClose`, `readReactComponentOptions.callback(some)`, `assertWrappableComponent.callback(filter)`, `assertWrappableComponent.callback(map)`, `reportReactError.callback(callReactCallback)`, `createContainerRef.callback(returned).callback(returned)`, `createReactComponent.ForgeFrameComponent.callback(latest callbacks effect)`, `createReactComponent.ForgeFrameComponent.callback(latest props effect)`.
- **M callbacks:** `createContainerRefCache.callback(returned)`.
- **I callbacks:** `createContainerRef.callback(returned)`, `createReactComponent.ForgeFrameComponent.callback(mount effect)`, `createReactComponent.ForgeFrameComponent.callback(instanceRef effect)`, `createReactComponent.ForgeFrameComponent.callback(prop-sync effect)`, `createReactComponent.ForgeFrameComponent.callback(prop-sync effect).callback(drainPropUpdates)`.

Evidence: [react](_index.md#evidence-react); typecheck.

### [drivers/react/lifecycle.ts](../../packages/forgeframe/src/drivers/react/lifecycle.ts)

Creating the mount state, sync state and the instance handle, recognizing a held update's cancellation (a `CLOSED` error whose `cause` the core set to the failed render's error), and writing a ref are operations. `createInstanceHandle` builds the frozen `instanceRef` handle; its methods delegate to the instance and its `exports` getter reads it live. `publishHandle`, `unpublishHandle` and `retargetHandle` move the handle between the mount state and the `instanceRef` target; the ref write runs through `callReactCallback`, so a throwing callback ref is logged and render completion still calls `onRendered`, and close still calls `onClose`.

`callReactCallback` runs a wrapper callback and logs a throw or a rejected promise, so lifecycle work continues.

Mounting sequences construction, observer registration, render completion (publish the handle, then `onRendered`), and cleanup. Promise callbacks discard results once the sync state is inactive before applying state; a render failure already reported on the `error` event is not reported again.

- **O:** `isHeldUpdateCancellation`, `createMountState`, `createPropSyncState`, `createInstanceHandle`, `createInstanceHandle.exports`, `assignRef`, `callReactCallback`, `callReactCallback.log`.
- **I:** `createInstanceHandle.close`, `createInstanceHandle.focus`, `createInstanceHandle.resize`, `createInstanceHandle.show`, `createInstanceHandle.hide`, `clearRef`, `mountReactInstance`.
- **M:** `publishHandle`, `unpublishHandle`, `retargetHandle`.
- **Retained rationale —** `publishHandle`, `unpublishHandle`: each makes one transition of the published-handle state and writes the target through `assignRef` or `clearRef`, isolated by `callReactCallback`; splitting would separate a field write from the ref write it records. `retargetHandle`: it sequences `unpublishHandle` and `publishHandle` around the one `target` field write they depend on.
- **O callbacks:** `mountReactInstance.callback(returned).callback(catch)`.
- **I callbacks:** `publishHandle.callback(callReactCallback)`, `unpublishHandle.callback(callReactCallback)` (each calls `assignRef` or `clearRef` for `callReactCallback`; the first records the returned cleanup), `mountReactInstance.callback(on error)`, `mountReactInstance.callback(once close)`, `mountReactInstance.callback(then fulfilled)`, `mountReactInstance.callback(then rejected)`, `mountReactInstance.callback(returned)`. Their single state writes (`reported.add`, `syncState.rendered`, releasing `syncState`) record where the sequence is; the error callback's record lets the render rejection skip a second report.

Evidence: [react](_index.md#evidence-react); typecheck.

### [drivers/react/prop-sync.ts](../../packages/forgeframe/src/drivers/react/prop-sync.ts)

Comparison, shallow snapshots, omission resets, and queue acknowledgement and failure transitions are explicit operations. Draining composes them around `updateProps` and checks that the sync state is still active before each update. There is no render gate: the core holds updates made during `render()`.

- **O:** `shallowEqualProps`, `deactivatePropSyncState`, `snapshotProps`, `buildPropUpdate`, `failPropUpdate`, `acknowledgePropUpdate`.
- **I:** `drainPropUpdates`.
- **O callbacks:** `snapshotProps.callback(filter)`.
- **M:** `enqueuePropSnapshot`.
- **Retained rationale —** `enqueuePropSnapshot`: Comparison chooses either one pending retry flag or an appended prepared payload, marked as the retry when it equals the last failed snapshot. This short queue adapter keeps equivalent-commit behavior readable; comparison, reset construction and failure transitions are separate operations.

Evidence: [react](_index.md#evidence-react); typecheck.

### [react.ts](../../packages/forgeframe/src/react.ts)

**Contract only:** re-exports. The `forgeframe/react` entrypoint exports `createReactComponent` and the types `ReactComponentOf`, `ReactComponentOptions`, `ReactComponentProps` and `ReactInstance`; it is built with the root entry in one library build, so both share one core.

Evidence: [react](_index.md#evidence-react), [contract](_index.md#evidence-contract); typecheck.
