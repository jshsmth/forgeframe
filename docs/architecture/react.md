---
name: architecture/react
title: React commit flow
desc: The React wrapper's effect order, instanceRef handle, and commit synchronization.
tags: []
sources: []
created: 2026-10-01T01:55:30Z
updated: 2026-12-30T06:55:27Z
---

# React commit flow

## Effect order

The wrapper runs its effects in this order:

1. Update the callback refs.
2. Update the latest-props ref.
3. Mount an instance for the current `context`, with those props.
4. Move the `instanceRef` handle when the `instanceRef` prop has changed.
5. Compare the committed props and send changes.

The container element's ref is a callback created once per forwarded ref. React therefore attaches and forwards the element during commit, before layout effects. A React 19 cleanup returned by a forwarded callback replaces its `null` call.

## `instanceRef`

`instanceRef` receives a frozen handle: `uid`, a live `exports` getter, `event`, `close`, `focus`, `resize`, `show`, and `hide`. It has no `render` or `updateProps`, which the wrapper owns.

- **Set** only after the current mount's `render()` resolves, immediately before `onRendered`. It is never set after a failed render.
- **Cleared** before `onClose` when the instance closes, whether the host, the user, the handle, or cleanup closed it, and when the wrapper unmounts or `context` remounts it.
- **StrictMode.** React throws one instance away and mounts the same wrapper again in one task. That instance reports no `onClose`: an app that hides the wrapper on `onClose` would otherwise never show it. An app can also really unmount the wrapper in the task that mounted it. The cleanup cannot tell the two apart, so it decides in a microtask, once the second mount would have happened, and then reports the close.
- **Written** only by the current mount. A callback ref's React 19 cleanup replaces its `null` call. A callback ref that throws is logged like the other wrapper callbacks, so `onRendered` and `onClose` still run.

A render failure that also arrives on the `error` event is reported to `onError` once.

## Prop synchronization

Each mounted instance has its own sync state.

- **Snapshots.** A commit produces a shallow snapshot without `undefined`-valued keys, so passing `undefined` and omitting a prop are the same commit. A key that was sent before and is now omitted is sent as `undefined`, which resets it in core.
- **Order.** Updates are sent one at a time, in commit order.
- **Retry.** A failed snapshot gets one retry, from an equal commit made while it was pending or after it failed. If the retry fails too, equal commits are ignored until the props change, so an `onError` that sets parent state cannot resubmit it forever.
- **During `render()`.** A commit is sent at once, and the core holds it until the render settles. If the render fails, the held update's `CLOSED` rejection is not reported, because the render failure is.
- **Stale work.** Sending stops once the instance's sync state is inactive, so failed or obsolete work cannot change a new mount's refs or queue. Cleanup deactivates the queue before it closes the instance and unsubscribes.
