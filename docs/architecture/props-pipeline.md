---
name: architecture/props-pipeline
title: Props update pipeline
desc: The serialized props update sequence, from patch merge to host delivery and notification.
tags: []
sources: []
created: 2026-10-01T01:55:30Z
updated: 2026-12-31T23:49:16Z
---

# Props update pipeline

## Update sequence

`updateProps()` puts each update through one queue. An update then runs these steps in order:

1. Merge the patch into a copy of the raw input.
2. Convert the patched props with their schemas, which also apply defaults.
3. Check that each schema accepts its own output unchanged, and recheck the other props.
4. Run the component `validate`, then recheck every prop.
5. Resolve the URL and check its origin. After a `url` function, recheck every prop. Then check the arrays the host may receive.
6. Commit the new snapshot.
7. Send the props to the host, when its window is open and its session has not ended. After a host TEARDOWN this step is skipped, because the next session's bootstrap snapshot carries the commit.
8. Emit `props`.

A failure in steps 1 to 5 leaves the previous snapshot intact. A transport failure in step 7 does not roll back the committed consumer state.

## Queue

- **Entry.** A queue entry is installed before schema transforms or the component `validate` can re-enter, including before a host connects.
- **Order.** The first update outside a render hold starts synchronously. Later entries run in FIFO order, and a failure does not block them.
- **Shared with bootstrap.** Host bootstrap and updates use the same queue, so bridge batches never overlap.
- **Render hold.** A render attempt adds one entry, its hold. Updates admitted after it wait without running user code. The render's own bootstrap reads run inside it. It releases once, when the attempt settles.
- **Teardown.** Teardown abandons the queue tail and releases the hold, so every held update settles.

## Presence and defaults

- **One source.** A prop's schema alone decides its presence, default, and value, in the direct and the wrapped form and on both sides. Normalization runs the schema on `undefined` for an omitted prop, so a schema that rejects `undefined` makes the prop required. The missing value fails with the schema's "Validation failed" message.
- **`undefined` means "not supplied"** in the factory input, update patches, and React props. The raw input keeps such a key, and every reader treats it as absent.
- **Patches.** An update normalizes only the patched keys, or every key while a construction failure is pending. A key reset to `undefined` takes its default again, has no value when optional, or rejects the update when required. Unchanged keys keep their normalized values. The normalized snapshot keeps every declared prop as an own key.
- **Deferred failures.** A schema failure during construction does not throw. The instance keeps an empty snapshot that is never delivered. It rethrows the failure at render, at each trust boundary, and for updates until one normalizes every prop.
- **Own properties.** Prop keys are read from own properties, on both sides and in shaped object schemas. An omitted name that exists on `Object.prototype` therefore counts as missing, and a stale key is removed by own membership in the new snapshot.
- **Default values.** A callback default is a factory that returns the callback; the result is checked without calling it. Other defaults are plain values. `prop.*` copies array, plain-object, and `Date` defaults on each use, copying shared and cyclic references once, so instances never share them. A default removes `undefined` from the output type unless the default can be `undefined`.

## Validation

- **Self-acceptance.** Each normalized value must pass its own schema unchanged (`validateUnchanged`, shared by normalization, the consumer's rechecks, and the host). Normalization reports a violation as a definition mistake.
- **Proven self-acceptance.** Most `prop.*` outputs accept themselves by construction, so normalization validates them once. A schema calls `doubtOutput()` when that is not certain: after another library's schema, a default that its own schema may not accept, a union with a trim, a default or another library's schema in it, or an object that is returned instead of its copy. One doubt sends the whole prop through the second validation and comparison. A new schema type that can change its own output must call it too.
- **Checks without a copy.** `validateUnchanged` first asks a `prop.*` schema whether it accepts the value unchanged (`_accepts`). That walk copies nothing and runs no app schema, default, or getter. Anything it cannot settle, such as a getter or a `Proxy` whose reads and descriptors disagree, is validated and compared as before.
- **Replaced `validate`.** An app can replace a `prop.*` schema's `~standard.validate`, for example with a stricter one or a spy. Each use compares the function with the one the schema was made with. A replaced one runs as another library's schema does, without the shortcuts above.
- **Rechecks.** Trust boundaries recheck supplied inputs and normalized outputs, so a mutated value is caught before it is used. In step 3, an update skips the keys it has just normalized.
- **Rechecks after callbacks.** The component `validate` and a `url` function receive the candidate's own props and can change them, so an update rechecks every input and output after each one, as a render does. A change that the schema accepts unchanged is kept. A component with neither option skips these rechecks, because each one runs every schema twice more. Such an update therefore does not catch a schema that changes another prop of the same patch.
- **Rechecks in a render.** A render checks the props before the component `validate`, and again before user code receives them. It skips a check that nothing could have invalidated or that another check covers:
  - Resolving a static `url` rechecks only when the component has a `validate`.
  - Resolving static `dimensions` for an iframe does not recheck, because the recheck that precedes the frame's name also precedes `attributes`, `style`, and the templates. That recheck catches a change by a `url` function or a `render` listener.
  - A popup builds its name only after its templates ran, so resolving its `dimensions` always rechecks. The context that `render()` chose decides this, not the component's `context` option.
- **Synchronous only.** An asynchronous schema or component `validate` is refused with `VALIDATION`. The returned promise is observed, so it cannot cause an unhandled rejection. Detection works across realms and inside composite schemas.
- **Strings and numbers.** String URL schemas accept absolute HTTP(S) URLs and return the input unchanged. Number schemas accept only finite numbers, so JSON transport cannot turn them into `null`. Refinements accumulate instead of overwriting each other, so `.email().pattern()` and `.min(10).positive()` enforce both rules.
- **Objects.** `prop.object` validates by copying fields. It rejects values that this would change: `Map`, `Set`, `RegExp`, and promises, and objects that inherit a `toJSON()`, such as `Date` and `URL`.
- **Composites.** `prop.object`, `prop.record`, `prop.tuple`, `prop.union`, and `prop.array` reject a missing nested schema when they are built. `prop.union` also rejects a function with `args` or `returns` schemas at any depth.
- **Callbacks.** Validation checks only that a callback is a function. Its `args` and `returns` schemas apply to each remote call; see [Function bridge](messages.md#function-bridge).

## Declaration checks

`create()` and `initHost()` run these before registering a factory or creating a host runtime:

- An entry set to `undefined` is dropped. The prop counts as undeclared: a page that passes it is rejected, and a host discards a field delivered for it.
- `then` and `children` are reserved, and `__proto__` is rejected.
- An entry defined by a getter or setter is rejected. So is a `schema`, `deliverTo`, `sendToHost`, `queryParam`, or `bodyParam` that is an accessor or inherited. These fields are read again at normalization and delivery, so they must not change.
- A wrapped definition needs a `schema` and accepts no options beyond the delivery fields above. A removed option (`serialization`, `required`, `default`, `value`, `decorate`, `hostDecorate`, `validate`, `alias`, `sameDomain`, `trustedDomains`, `outputSchema`) throws an error that names its replacement.
- `deliverTo` must be `'same-origin'` or a valid matcher, and `sendToHost` a boolean.
- `queryParam` and `bodyParam` must be a boolean or a non-empty name. Two props cannot share a name, and neither option combines with `deliverTo: 'same-origin'`.

An unknown `create()`, `render()`, `initHost()` or `getPeerInstances()` option also rejects, so that a later release can add the name without changing what an existing call does.

## Undeclared props

Normalization rejects a supplied prop that has no definition, at creation (reported by `render()`) and in `updateProps()`. A host keeps dropping undeclared fields without an error, because its definitions can be older or newer than the page's. A 3.x release can therefore reserve a prop name without taking it from a page that already sends it.

## Delivery

One pure decision over the definition and the observed host says whether a prop is delivered. `sendToHost` must not be `false`, and `deliverTo` must be one of these:

- absent;
- `'same-origin'`, with a host verified to share the consumer's origin;
- a matcher that admits the host's origin.

Which host is observed depends on the step:

| Step | Host origin used |
| --- | --- |
| Bootstrap and updates | The browser-verified host |
| Initial query and POST body | The pinned URL's origin, treated as not yet same-origin, so `'same-origin'` props never enter the initial request |
| The host's own check | Its own origin and the verified consumer origin |

**Parameters.** `queryParam` and `bodyParam` name the parameter (`true` for the prop key). Dates, also inside objects, become ISO strings even when the page replaces `Date.prototype.toJSON`. Other objects become JSON. Functions, `undefined`, `null`, invalid dates, and objects that JSON encodes as `undefined` are omitted.

**Values that cannot cross.** Delivered props reject values that JSON would change, such as a `Map` or `NaN`, at the same point; see [Serialization](serialization.md#rejected-values).

**Arrays.** Arrays in delivered props reject `undefined` entries and sparse holes before render resources are created or an update is committed. Item defaults apply first, and props that are not delivered are exempt. Custom JSON encoders run at delivery, so the arrays they return are checked then. Without these checks, JSON would turn the missing entries into `null`.

## Host side

1. **Filter.** The host drops fields it does not expect, before decoding them.
2. **Decode.** It decodes the rest, and drops `then` and `children`, so an unchecked consumer cannot make the props object a thenable.
3. **Validate.** It fills a missing prop with the default of its own schema, so a host can declare a prop before its consumers do. The callbacks in such a default get the checks and promises of sent ones (`core/host/local-defaults.ts`); its other values stay as they are. Then it checks every expected prop. A missing required prop, or a value the schema rejects or changes, rejects the whole snapshot. A change means that the two definitions differ, and applying it could drop data the consumer sent.
4. **Reconcile.** It points the stable callbacks at the new snapshot, removes stale keys from the live props object, and assigns the new values. The object that `ready` resolved to keeps its identity.
5. **Notify.** Each `host.onProps` subscriber receives the new snapshot. This is the only way to observe updates.

**Stable callbacks.** For each top-level prop whose decoded value is a function, `HostPropsRuntime` keeps one function for the session and puts it in the live props object and in every snapshot. When called, it reads the wrapper that the last committed snapshot holds for that prop, or rejects with `CLOSED` when there is none.

- Schemas see the decoded wrapper, and the switch happens only after validation, so a rejected snapshot changes nothing.
- The switch happens before the acknowledgement that lets the consumer retire old IDs. A call the host sends before the switch is posted before that acknowledgement, so it still finds its function.
- Entries outlive a removed prop, so a saved copy works again when the prop returns. Declared props bound their number; a host with `props: 'unchecked'` keeps one entry per callback name it has received.
- Callbacks nested in objects and arrays have no stable path, so the host gets their wrappers directly.

**Subscribers.** Registrations are snapshotted after commitment. A new or re-registered observer waits for the next update, and a cancelled one is skipped. Notification does not wait for a subscriber, so a slow one cannot delay the acknowledgement. `onProps` returns an unsubscribe function.

**Expected props.** The host excludes definitions with `sendToHost: false` and those whose `deliverTo` excludes its origin. It neither requires nor accepts these props, even from a stale or misconfigured consumer, so they never enter host state or notifications. The consumer still validates them. Undeclared fields are discarded the same way. Only a tag-agnostic host started with `props: 'unchecked'` keeps every field, unvalidated; a component without `props` has empty definitions, so its host keeps none.

**Fixed definitions.** Host definitions do not change after `initHost()` starts the runtime. An update that is acknowledged while bootstrap is pending replaces the bootstrap's snapshot, and passes the same filter.
