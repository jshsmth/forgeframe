---
name: callables/utilities
title: Utility and window callables
desc: Constraints, deliberately mixed helpers, and boundary tests for utils/ and window/.
tags: []
sources: []
created: 2026-10-27T21:30:00Z
updated: 2026-12-29T08:10:18Z
---

# Utility and window callables

Covers `utils/` and `window/`. Rules about a single function are in its TSDoc. The [index](_index.md) defines *mixed* and lists the test groups.

## Constraints

- **One JSON encoder.** Encode application values that cross windows with `stringifyForWire`, never `JSON.stringify`, so a value JSON cannot encode always fails as `VALIDATION`. The `window.name` metadata is exempt, because ForgeFrame builds it from plain strings and a number.
- **Array admission matches the bridge.** `assertDefinedArrayEntries` (`utils/wire-value.ts`) must walk arrays entry by entry and skip `__proto__`, as `serializeFunctions` (`communication/bridge.ts`) does. Otherwise it refuses props the bridge could send, or misses an entry it could have caught before the commit. It leaves objects with a `toJSON()` to the delivery check, because it must not run their encoder.

## Deliberately mixed

| Function | Why it is not split |
| --- | --- |
| `generateUID` | A separate timestamp function would wrap one `toString(36)`. |
| `unboxJsonPrimitive` | The array guard and the `"{}"` comparison only make sense beside the one encoding they qualify. That encoding uses `stringifyForWire`, so a boxed `BigInt` fails as `VALIDATION`. |
| `buildWindowName` | Adding the prefix is its only rule. |
| `readWindowNamePayload` | The `try` and the prefix check protect the read they sit beside. |
| `isForgeFrameWindow` | It only turns a classification into a boolean. |

## Tests

Run the [utilities](_index.md#evidence-utilities) group, except for these modules:

| Module | Run |
| --- | --- |
| `utils/bounded-map.ts` | [messaging](_index.md#evidence-messaging), [props](_index.md#evidence-props) |
| `utils/browser.ts` | [contract](_index.md#evidence-contract) |
| `utils/dimension.ts` | [dimension.test](../../packages/forgeframe/tests/unit/dimension.test.ts), [popup.test](../../packages/forgeframe/tests/unit/popup.test.ts) |
| `utils/error.ts` | [error.test](../../packages/forgeframe/tests/unit/error.test.ts), [messaging](_index.md#evidence-messaging) |
| `utils/json.ts` | [props-serialize.test](../../packages/forgeframe/tests/unit/props-serialize.test.ts), [messaging](_index.md#evidence-messaging), [consumer-transport.test](../../packages/forgeframe/tests/unit/consumer-transport.test.ts), [object-prop-roundtrip.test](../../packages/forgeframe/tests/integration/object-prop-roundtrip.test.ts) |
| `utils/origin.ts` | [messaging](_index.md#evidence-messaging), [consumer](_index.md#evidence-consumer) |
| `utils/own-field.ts` | [props](_index.md#evidence-props), [react](_index.md#evidence-react) |
| `utils/promise.ts` | [utilities](_index.md#evidence-utilities), and [props](_index.md#evidence-props) for `observeAsyncResult` |
| `utils/realm-values.ts` | [realm-values.test](../../packages/forgeframe/tests/unit/realm-values.test.ts), [props](_index.md#evidence-props), [cross-realm-props.test](../../packages/forgeframe/tests/integration/cross-realm-props.test.ts), [navigation.spec](../../packages/forgeframe/tests/browser/navigation.spec.ts) |
| `utils/url.ts` | [url.test](../../packages/forgeframe/tests/unit/url.test.ts), [consumer-navigation.test](../../packages/forgeframe/tests/unit/consumer-navigation.test.ts) |
| `utils/wire-value.ts` | [props-serialize.test](../../packages/forgeframe/tests/unit/props-serialize.test.ts), [props](_index.md#evidence-props), [messaging](_index.md#evidence-messaging), [cross-realm-props.test](../../packages/forgeframe/tests/integration/cross-realm-props.test.ts), [prop-rechecks.test](../../packages/forgeframe/tests/integration/prop-rechecks.test.ts), [navigation.spec](../../packages/forgeframe/tests/browser/navigation.spec.ts) |
