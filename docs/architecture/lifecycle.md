---
name: architecture/lifecycle
title: Lifecycle and teardown
desc: Close and teardown order, deregistration, and event subscription and dispatch rules.
tags: []
sources: []
created: 2026-10-01T01:55:30Z
updated: 2026-12-28T09:28:26Z
---

# Lifecycle and teardown

## Close and teardown

- **Shared completion.** `close()` installs a shared completion promise before it emits `close`, and destruction installs its own. Repeated and reentrant close requests wait for that operation, including deregistration and `closed`, without repeating cleanup or events.
- **Failed renders.** A failed render that tears the instance down emits `closed` without `close`. A `close()` that arrives during that cleanup waits for it.
- **Deregistration.** Consumer teardown removes the instance from its factory and the index through a callback the factory supplies, so no public listener takes part. This runs before `closed`, the last event. The emitter is then disposed: later subscriptions are accepted and never called.

## Events

- **Private emitters.** `instance.event` and the host's `on`/`once` are frozen facades that subscribe only to known names. Nobody outside the runtime can emit or remove another caller's listeners. Removed v1 names throw an error that names the replacement.
- **One registration per handler.** As with DOM listeners, registering a handler again for the same event keeps the first registration. An unsubscribe function removes only the registration it created, including a pending `once`.
- **Changes during dispatch.** Dispatch takes a snapshot of the registrations before it calls any. Subscriptions added during dispatch wait for the next emission. Listeners removed before their turn are skipped, even when they are registered again. A `once` observer can rearm itself without running twice in one emission.
- **`focus`** is emitted only when a focus request reaches a mounted iframe or a popup. A popup that has just closed still counts until the close watcher notices.
- **`exports`** is emitted after a verified EXPORT that passes the `exports` schema has replaced `instance.exports`. A reconnection clears `exports` without an event.
