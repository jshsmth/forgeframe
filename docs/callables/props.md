---
name: callables/props
title: Prop schema callables
desc: Deliberately mixed helpers and boundary tests for props/.
tags: []
sources: []
created: 2026-10-27T21:30:00Z
updated: 2026-12-31T01:47:36Z
---

# Prop schema callables

Covers `props/`. [Props update pipeline](../architecture/props-pipeline.md) holds the presence, validation, declaration, and delivery rules. Rules about a single function are in its TSDoc. The [index](_index.md) defines *mixed* and lists the test groups.

## Deliberately mixed

| Function | Why it is not split |
| --- | --- |
| Fluent builder methods in `props/prop/` | Each clones the schema, sets one constraint, and returns the same typed builder. A wrapper would add indirection. The one-line shortcuts keep the fluent vocabulary. |
| `PropSchema._validateInput` | Presence is a short run of guards that each return. Their order is the rule: a default wins over optionality. |
| `PropSchema._getDefaultValue` | It only states which kind of default it holds, a factory or a value to copy. |
| `FunctionSchema._validateInput` | A function default is a factory, so its result needs a check of its own. The presence rules are two guards around shared calls. |
| `FunctionChecks.checkArguments`, `FunctionChecks.checkResult` | Each skips an undeclared side with one guard. The count check belongs to the argument list it reads. |
| `assertPropDefinitions` | The parameter-name clash rule needs every earlier entry. A separate pass would read the definitions twice. |
| `validateUnchanged` | Every trust boundary reads its outcome, so the comparison stays with the schema run it describes. The `_accepts` shortcut is one guard before both. |
| `validateFields`, `fieldsMatch` | Each is one walk over an object whose steps depend on the order: declared fields, then the rest. Every row of a large prop runs them, so they share no per-field callback. |
| `validateWithSchema` | The throw belongs to the schema run it reports. |
| `propsToRequestParams` | Naming the parameter is one expression inside the loop that applies the delivery policy. |
| `serializePropParameter` | Each branch is one expression. Objects use `stringifyForWire`, so a value JSON cannot encode fails as `VALIDATION`. |
| `serializeProps` | Skipping an `undefined` result is one guard per key. |

## Tests

Run the [props](_index.md#evidence-props) group, except for these modules:

| Module | Run |
| --- | --- |
| `definition-checks.ts` | [props](_index.md#evidence-props), [component.test](../../packages/forgeframe/tests/unit/component.test.ts), [consumer-host-handshake.test](../../packages/forgeframe/tests/integration/consumer-host-handshake.test.ts) |
| `exports.ts` | [props](_index.md#evidence-props), [consumer](_index.md#evidence-consumer), [host](_index.md#evidence-host) |
| `function-checks.ts` | [props](_index.md#evidence-props), [messaging](_index.md#evidence-messaging) |
| `serialize.ts` | [utilities](_index.md#evidence-utilities) |
