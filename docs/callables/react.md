---
name: callables/react
title: React driver callables
desc: React adapter callables for lifecycle and prop synchronization with their IOSP classifications and boundary tests.
tags: []
sources: []
created: 2026-10-27T21:30:00Z
updated: 2026-12-27T02:44:44Z
---

# React driver callables

Classifications use the legend and evidence groups in the [callable reference index](_index.md). Update an entry when its callable changes, and run the suites its evidence names.

### [drivers/react.ts](../../packages/forgeframe/src/drivers/react.ts)

The wrapper imports React's own APIs; its type parameter is the component, its props come from `InputOf` of the component plus `ReactComponentProps<ExportsOf<C>>`, and its internal mount state uses the untyped `ComponentInstance`. `assertReactComponentArguments` reads the component's options from the registry once and applies the call-shape rules (no second argument, a ForgeFrame component, no reserved wrapper prop names, read through the shared `hasOwnDeclaredField` own-field rule as `create()` reads them, so an `undefined` entry counts as omitted), each a `VALIDATION` error; its tag names the wrapper.

`splitWrapperProps` separates the wrapper's own props from the forwarded ones by the one reserved-name list (which also reserves React's `key`), the mount state comes from `createMountState`, and `containerStyle` is the container's presentation policy (error or default layout, the caller's `style` winning).

**Hooks and refs.** Hooks are unconditional and keep their order. Hook callbacks coordinate the lifecycle and queue helpers through the mount state ref. The container's ref is a callback created by `createContainerRef` and memoized per forwarded ref by `createContainerRefCache`, so a render React discards cannot replace a committed ref's callback, and React attaches and forwards the element during commit, before layout effects. The callback records the element and forwards it through the lifecycle module's `assignRef`, the one ref writer; a forwarded callback's React 19 cleanup replaces the `null` call on detach.

The prop-sync effect's error observer drops a held update's `CLOSED` rejection while the render has not completed and the error carries the failed render's error as `cause` (`isHeldUpdateCancellation`).

- **O:** `splitWrapperProps`, `containerStyle`, `createContainerRef`.
- **M:** `assertReactComponentArguments`, `createContainerRefCache`.
- **Retained rationale —** `createContainerRefCache`: the memo is the operation, and calling the `createContainerRef` factory is what it memoizes; its returned lookup callback is the same mix.
- **Retained rationale —** `assertReactComponentArguments`: It reads the registry's options once and applies three short call-shape rules to them; a separate lookup step would only pass the options through.
- **I:** `reportReactError`, `createReactComponent`, `createReactComponent.ForgeFrameComponent`, `createReactComponent.ForgeFrameComponent.callback@368.onError`.
- **O callbacks:** `createReactComponent.ForgeFrameComponent.callback@368.onRendered`, `createReactComponent.ForgeFrameComponent.callback@368.onClose`, `assertReactComponentArguments.callback@177`, `assertReactComponentArguments.callback@183`, `reportReactError.callback@274`, `createContainerRef.callback@258.callback@262`, `createReactComponent.ForgeFrameComponent.callback@355`, `createReactComponent.ForgeFrameComponent.callback@362`.
- **M callbacks:** `createContainerRefCache.callback@234`.
- **I callbacks:** `createContainerRef.callback@258`, `createReactComponent.ForgeFrameComponent.callback@368`, `createReactComponent.ForgeFrameComponent.callback@388`, `createReactComponent.ForgeFrameComponent.callback@392`, `createReactComponent.ForgeFrameComponent.callback@392.callback@396`.

Evidence: [react](_index.md#evidence-react); typecheck.

### [drivers/react/lifecycle.ts](../../packages/forgeframe/src/drivers/react/lifecycle.ts)

Creating the mount state, sync state and the instance handle, recognizing a held update's cancellation (a `CLOSED` error whose `cause` the core set to the failed render's error), and writing a ref are operations. `createInstanceHandle` builds the frozen `instanceRef` handle; its methods delegate to the instance and its `exports` getter reads it live. `publishHandle`, `unpublishHandle` and `retargetHandle` move the handle between the mount state and the `instanceRef` target; the ref write runs through `callReactCallback`, so a throwing callback ref is logged and render completion still calls `onRendered`, and close still calls `onClose`.

`callReactCallback` runs a wrapper callback and logs a throw or a rejected promise, so lifecycle work continues.

Mounting sequences construction, observer registration, render completion (publish the handle, then `onRendered`), and cleanup. Promise callbacks discard results once the sync state is inactive before applying state; a render failure already reported on the `error` event is not reported again.

- **O:** `isHeldUpdateCancellation`, `createMountState`, `createPropSyncState`, `createInstanceHandle`, `createInstanceHandle.exports`, `assignRef`, `callReactCallback`, `callReactCallback.log`.
- **I:** `createInstanceHandle.close`, `createInstanceHandle.focus`, `createInstanceHandle.resize`, `createInstanceHandle.show`, `createInstanceHandle.hide`, `clearRef`, `mountReactInstance`.
- **M:** `publishHandle`, `unpublishHandle`, `retargetHandle`.
- **Retained rationale —** `publishHandle`, `unpublishHandle`: each makes one transition of the published-handle state and writes the target through `assignRef` or `clearRef`, isolated by `callReactCallback`; splitting would separate a field write from the ref write it records. `retargetHandle`: it sequences `unpublishHandle` and `publishHandle` around the one `target` field write they depend on.
- **O callbacks:** `mountReactInstance.callback@259.callback@261`.
- **I callbacks:** `publishHandle.callback@140`, `unpublishHandle.callback@151` (each calls `assignRef` or `clearRef` for `callReactCallback`; the first records the returned cleanup), `mountReactInstance.callback@239`, `mountReactInstance.callback@232`, `mountReactInstance.callback@245`, `mountReactInstance.callback@251`, `mountReactInstance.callback@259`. Their single state writes (`reported.add`, `syncState.rendered`, releasing `syncState`) record where the sequence is; the error callback's record lets the render rejection skip a second report.

Evidence: [react](_index.md#evidence-react); typecheck.

### [drivers/react/prop-sync.ts](../../packages/forgeframe/src/drivers/react/prop-sync.ts)

Comparison, shallow snapshots, omission resets, and queue acknowledgement and failure transitions are explicit operations. Draining composes them around `updateProps` and checks that the sync state is still active before each update. There is no render gate: the core holds updates made during `render()`.

- **O:** `shallowEqualProps`, `deactivatePropSyncState`, `snapshotProps`, `buildPropUpdate`, `failPropUpdate`, `acknowledgePropUpdate`.
- **I:** `drainPropUpdates`.
- **O callbacks:** `snapshotProps.callback@83`.
- **M:** `enqueuePropSnapshot`.
- **Retained rationale —** `enqueuePropSnapshot`: Comparison chooses either one pending retry flag or an appended prepared payload, marked as the retry when it equals the last failed snapshot. This short queue adapter keeps equivalent-commit behavior readable; comparison, reset construction and failure transitions are separate operations.

Evidence: [react](_index.md#evidence-react); typecheck.

### [react.ts](../../packages/forgeframe/src/react.ts)

**Contract only:** re-exports. The `forgeframe/react` entrypoint exports `createReactComponent` and the types `ReactComponentOf`, `ReactComponentProps` and `ReactInstance`; it is built with the root entry in one library build, so both share one core.

Evidence: [react](_index.md#evidence-react), [contract](_index.md#evidence-contract); typecheck.
