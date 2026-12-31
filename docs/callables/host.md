---
name: callables/host
title: Host runtime callables
desc: Deliberately mixed helpers and boundary tests for the host runtime.
tags: []
sources: []
created: 2026-10-27T21:30:00Z
updated: 2026-12-31T03:16:02Z
---

# Host runtime callables

Covers `core/host.ts` and `core/host/`. [Host start](../architecture/render-bootstrap.md#host-start) holds the order of the start checks, and [Host side](../architecture/props-pipeline.md#host-side) the order in which props are applied. Rules about a single function are in its TSDoc. The [index](_index.md) defines *mixed* and lists the test groups.

## Deliberately mixed

| Function | Why it is not split |
| --- | --- |
| `initHost` | The tag check is one comparison on the payload it has just read. |
| `readInitHostArguments` | Its argument-count rules are two guards on the call shape it is already resolving. |
| `readInitHostOptions` | It checks each option inline and hands the lists to shared checks. Splitting would move single guards. |
| `validateMessagingConsumerContext` | Only the messaging target must be an exact HTTP(S) origin, and that rule is one parse and one comparison. |
| `assertAllowedConsumerOrigin` | It is two guards, each with its throw. |
| `toHandshakeFailure` | It is one check and one construction before `toValidationFailure` decides the rest. |
| `HostPropsRuntime.applyBootstrap` | The `initialized` flag must change after the commit and before the notification. The choice of snapshot is one `??` on state it owns. |
| `HostPropsRuntime.commitCallbacks` | One pass records each top-level wrapper and swaps in its stable function, so the map and the snapshot cannot disagree. |
| `HostPropsRuntime.stableCallback` | It is a get-or-create on one map. |
| `HostPropsRuntime.expectedDefinitions` | It caches one call of the delivery policy. Choosing the input is one conditional. |
| `HostTransport.sendInitOnce` | The guard, the flag, and the launch must happen together, so INIT is sent once. |

## Tests

Run the [host](_index.md#evidence-host) group, and these suites as well:

| Module | Run |
| --- | --- |
| `auto-resize.ts`, `content-size.ts` | [host](_index.md#evidence-host), [auto-resize.test](../../packages/forgeframe/tests/unit/auto-resize.test.ts), [auto-resize-traces.test](../../packages/forgeframe/tests/unit/auto-resize-traces.test.ts), [self-sizing.spec](../../packages/forgeframe/tests/browser/self-sizing.spec.ts), [auto-width.spec](../../packages/forgeframe/tests/browser/auto-width.spec.ts) |
| `consumer-origin-policy.ts` | [host](_index.md#evidence-host), [consumer-origin-policy.test](../../packages/forgeframe/tests/unit/consumer-origin-policy.test.ts) |
