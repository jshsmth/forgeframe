---
name: callables
title: ForgeFrame callable reference
desc: What operation, integration, and mixed mean, and which tests to run for each area.
tags: []
sources: []
created: 2026-10-01T01:55:30Z
updated: 2026-12-30T00:14:19Z
---

# ForgeFrame callable reference

[[_index|..]]

[[callables/communication|communication]]: Deliberately mixed helpers and boundary tests for communication/.

[[callables/consumer|consumer]]: Deliberately mixed helpers and boundary tests for the consumer runtime.

[[callables/core|core]]: Deliberately mixed helpers and boundary tests for component definitions, the registry, and the instance index.

[[callables/entrypoints|entrypoints]]: Boundary tests for the package entry points, constants, errors, events, and type modules.

[[callables/host|host]]: Deliberately mixed helpers and boundary tests for the host runtime.

[[callables/props|props]]: Deliberately mixed helpers and boundary tests for props/.

[[callables/react|react]]: Deliberately mixed helpers and boundary tests for the React adapter.

[[callables/render|render]]: Deliberately mixed helpers and boundary tests for render/.

[[callables/utilities|utilities]]: Constraints, deliberately mixed helpers, and boundary tests for utils/ and window/.

***

These pages hold what the code does not show: why some functions deliberately mix two roles, constraints with no better home, and which tests to run after a change. They do not list functions. The [architecture guide](../architecture/_index.md) explains the workflows.

**Update a page only when a reason, a constraint, or its test map changes.** Put a note about a single function in its TSDoc or a comment beside it.

## Terms

- **Operation:** one cohesive rule, transformation, state transition, supplied-callback boundary, or platform action. Recursive codecs, traversals, and validation algorithms may use local helpers and still count as operations.
- **Integration:** sequences package behavior. Branches that select the next action, current-instance and cancellation guards, and passed-through values count as control flow.
- **Mixed:** a small helper that does both on purpose, because splitting it would only move a few statements into a wrapper. Its page gives the reason.

## Boundary tests

Each page names the group to run for its modules. Run `npm run typecheck` for every change.

| Group | Suites |
| --- | --- |
| <a id="evidence-props"></a>props | [props.test](../../packages/forgeframe/tests/unit/props.test.ts), [prop-schema.test](../../packages/forgeframe/tests/unit/prop-schema.test.ts), [schema.test](../../packages/forgeframe/tests/unit/schema.test.ts), [schema-contract.test](../../packages/forgeframe/tests/unit/schema-contract.test.ts), [schema-interoperability.test](../../packages/forgeframe/tests/unit/schema-interoperability.test.ts), [props-sync.test](../../packages/forgeframe/tests/integration/props-sync.test.ts), [prop-definition-checks.test](../../packages/forgeframe/tests/unit/prop-definition-checks.test.ts), [schema-self-acceptance.test](../../packages/forgeframe/tests/integration/schema-self-acceptance.test.ts), [exports-schema.test](../../packages/forgeframe/tests/integration/exports-schema.test.ts), [function-schemas.test](../../packages/forgeframe/tests/integration/function-schemas.test.ts), [object-prop-roundtrip.test](../../packages/forgeframe/tests/integration/object-prop-roundtrip.test.ts), [array-prop-transport.test](../../packages/forgeframe/tests/integration/array-prop-transport.test.ts) |
| <a id="evidence-messaging"></a>messaging | [bridge.test](../../packages/forgeframe/tests/unit/bridge.test.ts), [messenger.test](../../packages/forgeframe/tests/unit/messenger.test.ts), [messenger-routing.test](../../packages/forgeframe/tests/unit/messenger-routing.test.ts), [received-requests.test](../../packages/forgeframe/tests/unit/received-requests.test.ts), [protocol.test](../../packages/forgeframe/tests/unit/protocol.test.ts), [page-cache.test](../../packages/forgeframe/tests/integration/page-cache.test.ts), [function-prop-bridge.test](../../packages/forgeframe/tests/integration/function-prop-bridge.test.ts), [function-schemas.test](../../packages/forgeframe/tests/integration/function-schemas.test.ts), [error-causes.test](../../packages/forgeframe/tests/integration/error-causes.test.ts), [host-controls-routing.test](../../packages/forgeframe/tests/integration/host-controls-routing.test.ts) |
| <a id="evidence-render"></a>render | [consumer-renderer.test](../../packages/forgeframe/tests/unit/consumer-renderer.test.ts), [iframe.test](../../packages/forgeframe/tests/unit/iframe.test.ts), [popup.test](../../packages/forgeframe/tests/unit/popup.test.ts), [render-templates.test](../../packages/forgeframe/tests/unit/render-templates.test.ts), [body-param-bootstrap.test](../../packages/forgeframe/tests/integration/body-param-bootstrap.test.ts), [popup-host-handshake.test](../../packages/forgeframe/tests/integration/popup-host-handshake.test.ts), [secure-defaults.test](../../packages/forgeframe/tests/integration/secure-defaults.test.ts) |
| <a id="evidence-consumer"></a>consumer | [component.test](../../packages/forgeframe/tests/unit/component.test.ts), [component-instance-index.test](../../packages/forgeframe/tests/unit/component-instance-index.test.ts), [consumer-lifecycle.test](../../packages/forgeframe/tests/unit/consumer-lifecycle.test.ts), [consumer-window-controls.test](../../packages/forgeframe/tests/unit/consumer-window-controls.test.ts), [consumer-prop-callbacks.test](../../packages/forgeframe/tests/unit/consumer-prop-callbacks.test.ts), [consumer-transport.test](../../packages/forgeframe/tests/unit/consumer-transport.test.ts), [component-events.test](../../packages/forgeframe/tests/unit/component-events.test.ts), [prop-rechecks.test](../../packages/forgeframe/tests/integration/prop-rechecks.test.ts), [lifecycle-events.test](../../packages/forgeframe/tests/integration/lifecycle-events.test.ts), [consumer-host-handshake.test](../../packages/forgeframe/tests/integration/consumer-host-handshake.test.ts), [host-controls-routing.test](../../packages/forgeframe/tests/integration/host-controls-routing.test.ts), [instance-tracking.test](../../packages/forgeframe/tests/integration/instance-tracking.test.ts), [secure-defaults.test](../../packages/forgeframe/tests/integration/secure-defaults.test.ts), [exports-schema.test](../../packages/forgeframe/tests/integration/exports-schema.test.ts), [teardown.test](../../packages/forgeframe/tests/integration/teardown.test.ts) |
| <a id="evidence-host"></a>host | [host-security.test](../../packages/forgeframe/tests/unit/host-security.test.ts), [host-lifecycle.test](../../packages/forgeframe/tests/unit/host-lifecycle.test.ts), [host-handshake-errors.test](../../packages/forgeframe/tests/unit/host-handshake-errors.test.ts), [host-transport.test](../../packages/forgeframe/tests/unit/host-transport.test.ts), [props-sync.test](../../packages/forgeframe/tests/integration/props-sync.test.ts), [consumer-host-handshake.test](../../packages/forgeframe/tests/integration/consumer-host-handshake.test.ts), [host-startup.test](../../packages/forgeframe/tests/integration/host-startup.test.ts), [handshake-failure.test](../../packages/forgeframe/tests/unit/handshake-failure.test.ts), [protocol-version.test](../../packages/forgeframe/tests/integration/protocol-version.test.ts), [schema-self-acceptance.test](../../packages/forgeframe/tests/integration/schema-self-acceptance.test.ts), [secure-defaults.test](../../packages/forgeframe/tests/integration/secure-defaults.test.ts), [exports-schema.test](../../packages/forgeframe/tests/integration/exports-schema.test.ts) |
| <a id="evidence-react"></a>react | [react-host-sync.test](../../packages/forgeframe/tests/integration/react-host-sync.test.ts), [react-driver-faults.test](../../packages/forgeframe/tests/integration/react-driver-faults.test.ts), [react-prop-queue.test](../../packages/forgeframe/tests/unit/react-prop-queue.test.ts), [index-node-smoke.test](../../packages/forgeframe/tests/unit/index-node-smoke.test.ts) |
| <a id="evidence-utilities"></a>utilities | [utils.test](../../packages/forgeframe/tests/unit/utils.test.ts), [origin-pattern.test](../../packages/forgeframe/tests/unit/origin-pattern.test.ts), [window-helpers.test](../../packages/forgeframe/tests/unit/window-helpers.test.ts), [window-name-payload.test](../../packages/forgeframe/tests/unit/window-name-payload.test.ts), [props-serialize.test](../../packages/forgeframe/tests/unit/props-serialize.test.ts), [protocol.test](../../packages/forgeframe/tests/unit/protocol.test.ts) |
| <a id="evidence-contract"></a>contract | [package-contract.test](../../packages/forgeframe/tests/unit/package-contract.test.ts), [index-node-smoke.test](../../packages/forgeframe/tests/unit/index-node-smoke.test.ts), [index-side-effect-free.test](../../packages/forgeframe/tests/unit/index-side-effect-free.test.ts), [component-node-runtime-transition.test](../../packages/forgeframe/tests/unit/component-node-runtime-transition.test.ts) |

The [test index](../../packages/forgeframe/tests/README.md) describes compile-time and browser suites; [Developing ForgeFrame](../developing.md) lists validation commands.
