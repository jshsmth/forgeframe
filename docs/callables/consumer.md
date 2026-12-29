---
name: callables/consumer
title: Consumer runtime callables
desc: Deliberately mixed helpers and boundary tests for the consumer runtime.
tags: []
sources: []
created: 2026-10-27T21:30:00Z
updated: 2026-12-29T08:10:18Z
---

# Consumer runtime callables

Covers `core/consumer.ts` and `core/consumer/`. These architecture pages hold the rules that span files: [render and bootstrap](../architecture/render-bootstrap.md), [props pipeline](../architecture/props-pipeline.md), [lifecycle](../architecture/lifecycle.md), and [messages](../architecture/messages.md). Rules about a single function are in its TSDoc. The [index](_index.md) defines *mixed* and lists the test groups.

## Deliberately mixed

### Lifecycle (`ConsumerComponent`)

| Function | Why it is not split |
| --- | --- |
| `assertRenderActive` | The guard, the teardown, and the throw stay together, so every call site releases render resources before it reports the cancellation. |
| `assertPropsUpdateActive` | It is one shared check and one throw, which names the render failure as `cause`. |
| `closeFromOutside` | Recording who closed the window and starting the close are one request. The guard keeps the reason of an earlier close, which decides between `CLOSED` and `CANCELLED`. |
| `beginDestroy` | Marking the instance destroyed and rejecting the handshake are one transition, so no caller sees a destroyed instance with a live handshake. |
| `resolveUrl`, `resolveDimensions` | Each decides whether to recheck the props, then reads the value. The recheck must come before any user function receives the props. |
| `resize` | It picks one action from the renderer's outcome, and each branch is one statement. |

### Props (`ConsumerPropsPipeline`)

| Function | Why it is not split |
| --- | --- |
| `holdForRender` | Building the hold, installing it, and tracking its queue tail are one placement. Each step reads what the previous one created. |

### Renderer (`ConsumerRenderer`)

| Function | Why it is not split |
| --- | --- |
| `mountPrerenderContent` | Attaching an element can run user code that closes the instance, so each cancellation check must directly follow the DOM action it covers. |
| `openIframe` | The attachment guard protects the one navigation it sits beside. |
| `watchHostLoading` | A popup has nothing to wait for, so its branch is one call. |
| `completePrerender` | Each context's branch is a short cleanup of state the renderer owns. |

### Transport (`ConsumerTransport`)

| Function | Why it is not split |
| --- | --- |
| `constructor` | Choosing the first trusted origin is one conditional over the options it passes to the messenger. |
| `canDeliverProps` | It joins the window it owns with the bridge's record of whether that window's session ended. A copy of that record here could disagree with the bridge. |
| `isHostControlSource` | The guard refreshes the window before it refuses a message, so no caller can forget to follow a moved iframe. |
| `followMovedFrame`, `failHost` | Each is one transition of the host session. The bridge call and the report belong to it and must not be skipped. |

## Tests

Run the [consumer](_index.md#evidence-consumer) group, except for these modules:

| Module | Run |
| --- | --- |
| `prop-update.ts` | [consumer](_index.md#evidence-consumer), [prop-update.test](../../packages/forgeframe/tests/unit/prop-update.test.ts) |
| `props-pipeline.ts` | [consumer](_index.md#evidence-consumer), [consumer-props-queue.test](../../packages/forgeframe/tests/unit/consumer-props-queue.test.ts); for the render hold, also [body-param-bootstrap.test](../../packages/forgeframe/tests/integration/body-param-bootstrap.test.ts) and [props-sync.test](../../packages/forgeframe/tests/integration/props-sync.test.ts) |
| `renderer.ts` | [render](_index.md#evidence-render) |
| `peers.ts` | [consumer](_index.md#evidence-consumer), [consumer-peers.test](../../packages/forgeframe/tests/unit/consumer-peers.test.ts) |
| `transport.ts` | [consumer](_index.md#evidence-consumer), [destroyed-host-updates.test](../../packages/forgeframe/tests/integration/destroyed-host-updates.test.ts), [moved-frame.spec](../../packages/forgeframe/tests/browser/moved-frame.spec.ts) |
