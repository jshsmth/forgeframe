---
name: guide/props
title: Props System
desc: Prop schemas, Standard Schema libraries, defaults, URL and body props, updates, and cross-window callback values.
tags: []
sources: []
created: 2026-11-16T03:15:22Z
updated: 2026-12-31T05:18:51Z
---

# Props System

Props are declared with the fluent `prop` schema builders. Every `prop` schema implements [Standard Schema](https://standardschema.dev/), and props also accept schemas from any Standard Schema library.

## Defining Props

```typescript
import { create, prop } from 'forgeframe';

const MyComponent = create({
  tag: 'my-component',
  url: 'https://widgets.example.com/component',
  props: {
    name: prop.string(),
    count: prop.number(),
    createdAt: prop.date(),
    enabled: prop.boolean(),
    config: prop.object({ locale: prop.string() }),
    items: prop.array(prop.string()),
    position: prop.tuple(prop.number(), prop.number()),
    onSubmit: prop.function({ args: [prop.object({ email: prop.string() })] }),
    nickname: prop.string().optional(),
    theme: prop.string().default('light'),
    email: prop.string().email(),
    age: prop.number().min(0).max(120),
    username: prop.string().min(3).max(20),
    slug: prop.string().pattern(/^[a-z0-9-]+$/),
    status: prop.enum(['pending', 'active', 'completed']),
    tags: prop.array(prop.string()),
    scores: prop.array(prop.number().min(0).max(100)),
    metadata: prop.record(prop.string()),
    themeId: prop.union(prop.string(), prop.number()),
    user: prop.object({
      name: prop.string(),
      email: prop.string().email(),
      age: prop.number().optional(),
    }),
  },
});
```

<details>
<summary>Explanation</summary>

| Prop | Description |
|------|-------------|
| `name`, `count`, `enabled`, `config`, `items` | Basic types: string, number, boolean, object, array. Objects take their shape and arrays their item schema |
| `createdAt` | `prop.date()` validates real `Date` instances |
| `position` | `prop.tuple(...)` validates fixed positional arrays |
| `onSubmit` | Functions are bridged so the host can call them across origins |
| `metadata` | `prop.record(...)` validates every value of a dictionary |
| `themeId` | `prop.union(...)` accepts any of several schemas |

A prop is required exactly when its schema rejects `undefined`: `name` is required, `nickname` is optional, and `theme` falls back to `'light'`. The same rule applies to the object form below and on the host, and a missing value always fails with the schema's message, such as `Validation failed: name: Required`.

</details>

Pass only props that the component declares. `render()` and `updateProps()` reject with `VALIDATION` for any other prop, such as `Prop "titel" is not declared by the component`; a key whose value is `undefined` is ignored. A host drops fields it does not declare without an error, so its page and yours can be deployed at different times.

A host can therefore declare a new prop before the consumer does, as long as it is optional or has a default. The host applies its own default when the consumer sends no value. The callbacks in that default work like sent ones: they return promises and check their calls. Other values stay as they are, so this default can also hold one that cannot cross windows, such as a `Map`. A new field inside an object prop has to be `.optional()`: the host rejects an object that its schema would change.

## Prop Schema Methods

All schemas support these base methods:

| Method | Description |
|--------|-------------|
| `.optional()` | Makes the prop optional (accepts `undefined`) |
| `.nullable()` | Accepts `null` |
| `.default(value)` | Sets a non-callable default value, or a factory that returns the default |

A function prop's default must be a factory that returns the callback. ForgeFrame calls the factory when the input is omitted and validates its result; it never calls the returned callback while resolving the default.

A default replaces `undefined` input, so the output type of `.optional().default(x)` excludes `undefined` unless the default itself can be `undefined`. Passing `undefined` to `.default()` sets no default, so a required prop stays required; use `.optional()` instead.

```typescript
const onCancel = () => console.log('Cancelled');
const callbackSchema = prop.function({ args: [] }).default(() => onCancel);
```

## Schema Types

| Type | Factory | Methods |
|------|---------|---------|
| String | `prop.string()` | `.min()`, `.max()`, `.length()`, `.email()`, `.url()`, `.uuid()`, `.pattern()`, `.trim()`, `.nonempty()` |
| Finite number | `prop.number()` | `.min()`, `.max()`, `.int()`, `.positive()`, `.negative()`, `.nonnegative()` |
| Date | `prop.date()` | `.min()`, `.max()` |
| Error | `prop.error()` | |
| Regular expression | `prop.regexp()` | |
| Promise | `prop.promise(schema)`, where `schema` checks its value; see [Promises](#promises) | |
| Boolean | `prop.boolean()` | - |
| Function | `prop.function({ args, returns })`, which [checks calls](#checked-callbacks), or `prop.function.unchecked<T>()` | - |
| Array | `prop.array(itemSchema)` | `.min()`, `.max()`, `.nonempty()` |
| Tuple | `prop.tuple(...schemas)` | - |
| Object | `prop.object({...})` | `.strict()` |
| Record | `prop.record(schema)` | - |
| Enum | `prop.enum([...])` | - |
| Literal | `prop.literal(value)` | - |
| Union | `prop.union(...schemas)` | - |
| Any | `prop.any<T>()` | - |

Validation rules:

- Refinements accumulate: `prop.string().email().pattern(/@corp\.com$/)` requires both, and `.min(5).nonempty()` still requires 5 characters. Length checks run first, then URL syntax, then patterns; number integer checks run before bounds. The first failed rule is reported.
- `prop.number()` rejects `NaN`, `Infinity`, and `-Infinity`, which JSON would otherwise turn into `null`.
- `prop.string().url()` requires a parseable absolute HTTP(S) URL and returns the string unchanged. It composes with `.pattern()`; only `.trim()` changes the returned string.
- `prop.string().pattern()` takes a regular expression. Anything else, such as a string, throws a `VALIDATION` error when the schema is created.
- `prop.object(shape)` and `prop.array(item)` require their shape or item schema. For a value you deliberately do not check, use `prop.any<T>()`; the type parameter only types the value, and it accepts any defined value at runtime.
- Object schemas validate own fields only. An omitted field is `undefined`, so optional fields and defaults work for names such as `constructor` and `toString`, and inherited values are never treated as input.
- `prop.object(shape)` copies the fields of its input, so it rejects objects that copying would change:
  - An object that inherits a `toJSON()` method, such as a `Date`, a `URL` or a class that uses it to hide fields. Pass its `toJSON()` result, or use `prop.any()`, which delivers that result unchecked.
  - A `Map`, `Set`, `WeakMap`, `WeakSet`, `Promise` or `RegExp`.
  - A `File`, a `Blob`, a typed array or anything else that [cannot cross](#values-that-cannot-cross), also when it has fields of its own. A prop with `sendToHost: false` keeps the object itself.
- `prop.object(shape)` accepts other class instances by their own fields. One without any [cannot cross](#values-that-cannot-cross), also when every field of the shape is optional.
- Enum values, object shapes, and the item and branch arrays passed to `prop.tuple()` and `prop.union()` are copied when the schema is created. Changing the original array or object later does not affect the schema or the clones made by `.optional()`, `.nullable()`, and `.default()`.
- `Date` props and exports accept dates created in another window, and record schemas accept plain objects from another window; class instances are rejected.
- Literal and enum errors describe the rejected input without calling its `toJSON()`, so a later `prop.union()` branch can still accept it.

### Arrays in props and exports

Arrays delivered to the host, including nested arrays, must not contain `undefined` entries or sparse holes, because JSON would turn them into `null`. Use `null` with a nullable item schema, such as `prop.array(prop.string().nullable())`, or an item default, such as `prop.array(prop.string().default('fallback'))`. Standalone schema validation still accepts optional entries, and props withheld by `sendToHost` or `deliverTo` are not checked.

ForgeFrame reads each indexed entry directly, so arrays with a null prototype or an overridden `map` method deliver their actual entries. Normalized arrays are checked before the host opens or an update is committed, so a rejected update keeps the previous snapshot. Values produced by a custom `toJSON()` (including a computed `toJSON` property) are checked during delivery, after commitment. A `toJSON` field that is not a function is ordinary data.

## Using Standard Schema Libraries

ForgeFrame accepts any [Standard Schema](https://standardschema.dev/) compliant library (Zod, Valibot, ArkType, etc.):

```typescript
import { create } from 'forgeframe';
import { z } from 'zod';
import * as v from 'valibot';

const MyComponent = create({
  tag: 'my-component',
  url: 'https://widgets.example.com/component',
  props: {
    email: z.string().email(),
    user: z.object({ name: z.string(), role: z.enum(['admin', 'user']) }),
    count: v.pipe(v.number(), v.minValue(0)),
  },
});
```

Validation is synchronous. If a schema's `~standard.validate` returns a promise, ForgeFrame throws a `VALIDATION` error naming the prop and handles the promise so its rejection is not reported as unhandled.

## Advanced Prop Definitions

Use the object form when a prop needs transport rules in addition to validation. The schema still decides whether the prop is required and what its default is; the other fields only control how the value reaches the host.

```typescript
import { create, prop } from 'forgeframe';

const SecureWidget = create({
  tag: 'secure-widget',
  url: 'https://widgets.example.com/secure',
  props: {
    secret: {
      schema: prop.string(),
      deliverTo: 'same-origin',
    },
    partnerToken: {
      schema: prop.string(),
      deliverTo: ['https://pay.example.com', /^https:\/\/[a-z]+\.partner\.example$/],
    },
    auditId: {
      schema: prop.string().optional(),
      queryParam: true,
    },
    internalState: {
      schema: prop.any(),
      sendToHost: false,
    },
  },
});
```

| Option | Description |
|--------|-------------|
| `schema` | Required. Validates the prop, decides whether it is required, and supplies its default |
| `sendToHost` | Skip sending the prop to the host when set to `false`. Must be a boolean |
| `deliverTo` | Restrict which hosts receive the prop. `'same-origin'` delivers only after the loaded host is verified to share the consumer's origin, so the value is never in `window.name` or the initial query/POST request. An [origin matcher](advanced.md#origin-security) delivers only to matching host origins; `create()` rejects an empty array, an empty or blank origin, and `'same-origin'` mixed into an array |
| `queryParam` / `bodyParam` | Include the prop in the host page's initial HTTP request: `true` uses the prop key, a string names the parameter, and `false` is the same as omitting it. Two props cannot share a parameter name, and neither option combines with `deliverTo: 'same-origin'` |

A wrapped definition accepts only these fields, so a misspelled option such as `deliverto` fails to compile and `create()` rejects it, instead of silently delivering the prop to every host.

Transforms and refinements belong in the schema, such as `prop.string().trim()` or a Zod `.refine()`, and cross-prop rules belong in the component's `validate({ props })` option, which [runs only on the consumer](advanced.md#pre-render-checks). To compute a value from other inputs, compute it before calling the factory or `updateProps()`.

Each prop has one schema, and that schema must accept its own output unchanged. ForgeFrame runs it on the value you pass, then validates the normalized value again with the same schema at the consumer's trust boundaries and on the host. It rejects a value that comes back changed. The rule covers the direct and the wrapped form, and `sendToHost: false` props too.

- **Allowed:** idempotent transforms such as `prop.string().trim()`, coercions such as `z.coerce.number()`, refinements and defaults.
- **Rejected:** a transform that changes the type (string to number, string to `Date`), or that changes an already-normalized value again (such as dollars to cents). `create()` reports a type change at compile time when props are inferred, and `render()` or `updateProps()` rejects both at runtime.

To keep a convenient call site:

- Pass the type the host should receive: `z.number()`, and convert before calling the factory or `updateProps()`.
- Accept both forms in one schema: `z.coerce.number()`, or `z.union([z.iso.datetime(), z.date()]).transform((value) => new Date(value))`, whose `Date` output is valid input.
- Keep the raw type and convert it in the host after reading the prop.

```typescript
import { z } from 'zod';

const AmountComponent = create({
  tag: 'amount-component',
  url: 'https://widgets.example.com/amount',
  props: {
    amount: z.coerce.number().finite().default(1),
  },
});

AmountComponent({ amount: '2' }); // Host receives the number 2
AmountComponent(); // Host receives the default, 1
```

`prop.*` defaults that are arrays, plain objects or `Date`s are copied for every use, so instances never share them. Other schema libraries may return the same default object to every instance; pass a factory such as `z.array(z.string()).default(() => [])` when a default is mutated.

A host evaluates `sendToHost` and `deliverTo` itself, with its own origin and the verified consumer origin, to decide which props it expects:

- Props it is not meant to receive are not required, so a cross-origin host can share definitions that include a required `'same-origin'` secret.
- Fields for those props, and fields the host does not declare (including entries set to `undefined`), are discarded before decoding or validation, even if a stale or misconfigured consumer sends them. They never reach `await host.ready` or prop notifications.
- Only a tag-agnostic `initHost({ props: 'unchecked', consumerOrigins })` host keeps every field, unvalidated.

Component and React-wrapper types are inferred from the schemas. The factory input can be wider than the host props, because defaults make keys optional and coercions accept more types; read it with `InputOf<typeof C>` and the props with `PropsOf<typeof C>` (see [TypeScript](typescript.md)). Definition types such as `PropsDefinition<P>` are typed by the props alone, so a defaulted schema fits without an input type.

Transport notes:

- Props always cross as JSON through the function bridge. Callbacks at any depth arrive as remote functions, and `Date`s, errors, regular expressions and promises arrive as what they are, at bootstrap, on every update, and in `host.export(...)`.
- A value JSON cannot encode, such as a `BigInt` or a cycle, rejects with a `VALIDATION` error; for a `BigInt` the message has its path and the `cause` is the encoder's `TypeError`. In the first render's props, `render()` rejects with that error at the latest when the host asks for its props, instead of waiting for `initTimeout`. An error your own `toJSON()` throws reaches you unchanged.
- A value that JSON would change without an error also rejects with `VALIDATION` and its path, such as `Cannot send a value at filters.tags: Set does not survive JSON`. See [Values that cannot cross](#values-that-cannot-cross).
- Ordinary objects that contain transport marker fields stay ordinary data.
- An object's `toJSON()` result is delivered instead of its fields, as native JSON does, so a class can hide fields such as tokens. A root `toJSON()` that returns `undefined` omits the prop. A `URL` arrives as its `href`, and boxed primitives such as `new String('ab')` arrive unboxed. A boxed primitive whose prototype was set to `null` is not unboxed: it is sent as an ordinary record of its own fields.
- Arrays are read entry by entry, and an array's `toJSON()` is not called.
- A `JSON.rawJSON()` value arrives as the value its text represents, as `JSON.stringify` writes it. Consumer schemas validate the raw value itself, so return it from a custom `toJSON()` or pass it under a schema that accepts it, such as `prop.any()`.

### Errors and regular expressions

An `Error` and a `RegExp` can cross in props, exports, arguments and results, at any depth, also under `prop.any()`:

```typescript
import { create, prop, type RemoteErrorCause } from 'forgeframe';

const Checkout = create({
  tag: 'checkout-errors',
  url: 'https://payments.example.com/checkout',
  props: {
    onDecline: prop.function({ args: [prop.error()] }),
    postcode: prop.regexp().optional(),
  },
});

Checkout({
  onDecline: (error) => {
    const cause = error.cause as RemoteErrorCause | undefined;
    console.warn(cause?.code === 'card_declined' ? 'Try another card' : error.message);
  },
  postcode: /^\d{4}$/,
});
```

- **An error arrives as a plain `Error`,** like [one that a callback throws](../../README.md#errors): with its `message`, and with its `name` and its `code` in `cause`. The code crosses when it is a string or a finite number. The class, the stack, the original `cause`, the `errors` of an `AggregateError` and all other fields stay in their own window. So does the result of the error's own `toJSON()`, which often holds more than you want to share.
- **A regular expression arrives as a `RegExp`** with the same source and flags, and a `lastIndex` of 0. Browsers do not all know the same syntax. When the receiving browser cannot build it, the call or the update rejects with `VALIDATION` and the path of the value.
- **Do not trust a pattern from another site.** It can be written to take minutes on a short text, and the page hangs for that time. Accept one only from a site you trust, or send the name of a pattern that your own page keeps.
- **Neither fits in a URL or a POST body.** A prop with `queryParam` or `bodyParam` rejects them.

### Promises

A promise inside a prop, an export, an argument or a result arrives as a promise that settles with the same value or error. `prop.promise(schema)` checks the value it resolves to:

```typescript
import { create, prop } from 'forgeframe';

const Quote = create({
  tag: 'quote-panel',
  url: 'https://quotes.example.com/panel',
  props: {
    quote: prop.promise(prop.object({ total: prop.number() })),
  },
});

const fetchQuote = () => fetch('/api/quote').then((response) => response.json());
const instance = Quote({ quote: fetchQuote() });
// The widget renders at once, and shows the quote when it arrives.
await instance.render('#quote');
```

The value follows every rule for values: it can hold functions, `Date`s, errors and other promises, and a value that cannot cross rejects the promise with `VALIDATION`. With a schema, the window that receives the promise checks the value. A bad one rejects that promise, and not the update or the call that carried it.

- **Handle the rejection.** A rejection that nobody handles is silent in both windows, because ForgeFrame cannot know whether you will still look at the promise. Add a `catch`, or `await` it in a `try`.
- **A promise that never settles** rejects with `CLOSED` when the session ends. An open promise follows the rules of an open call: it rejects when the other page is closed, reloaded, moved or gone, and continues after the browser restores the page with Back.
- **After an update** that replaces the promise, the old one still settles. The same promise arrives as the same promise, however often you send it. After a reload, the new page gets the promises in the current props.
- **Limits.** A promise counts as a [function](#functions-in-arguments-and-results): up to 500 callbacks and promises in one set of props or exports, and 500,000 in calls.
- **Only real promises count.** A library's own kind, such as a query builder with a `then` method, rejects with `VALIDATION`; pass `Promise.resolve(query)`. A plain object with a `then` method crosses as an ordinary object.
- **Not for a callback's result.** A returned promise is awaited, so declare the value: `returns: prop.string()`, and not `returns: prop.promise(prop.string())`, which throws when you declare it.
- **It cannot go in a URL or a POST body.** A prop with `queryParam` or `bodyParam` rejects it.

A callback that returns a promise works as before: the caller's promise waits for it. In React, create the promise outside render or in `useMemo`, because each new one is a prop change.

### Values that cannot cross

These values reject in props, exports, and the arguments and results of calls, at any depth, even under `prop.any()` and when they come from another window. A prop with `sendToHost: false` may hold any of them.

| Value | Send instead |
|-------|--------------|
| `Map`, `URLSearchParams`, `Headers`, `FormData` | `Object.fromEntries(value)`; copy a file's fields separately |
| `Set` | An array, `[...value]` |
| `Blob`, `File`, `ArrayBuffer`, `SharedArrayBuffer`, typed arrays, `DataView` | A Base64 string, or a URL the other window can fetch |
| `Request`, `Response`, `ReadableStream` and other streams | The data you read from it |
| `NaN`, `Infinity`, `-Infinity` | `null` or a string, with a schema that accepts it |
| A symbol, a `BigInt` | A string |
| A window, such as `iframe.contentWindow`, open or closed, and another site's `location` | Nothing; each window has its own objects |
| A DOM or React event | The fields you need, or [nothing](#click-events) |
| Any other built-in object without fields of its own: `AbortSignal`, `MessagePort`, `FileList`, an iterator such as `map.values()`, a generator, a DOM node, `WeakMap` | The data the other window needs from it, such as `[...map.values()]` |
| A class instance without enumerable fields of its own, such as one whose fields are all `#private`, and an empty instance | A plain object with the data, or add a `toJSON()` method to the class |

An object with a `toJSON()` method sends that method's result, so a class that extends one of these can choose what it sends. An `undefined` object field is left out. Plain objects cross when they are empty too.

Other class instances cross by their own enumerable fields only. **Private fields and getters are left out without an error,** because ForgeFrame cannot see them. An instance with public and private fields sends only the public ones:

```typescript
class Price {
  currency = 'AUD';
  #amount = 5;

  // Without this method, the other window gets { currency: 'AUD' }.
  toJSON() {
    return { currency: this.currency, amount: this.#amount };
  }
}
```

## Passing Props via URL or POST Body (Advanced)

Use these flags only when the host server needs values in its initial HTTP request:

```typescript
const Checkout = create({
  tag: 'checkout',
  url: 'https://payments.example.com/checkout',
  props: {
    checkoutId: { schema: prop.string(), queryParam: true }, // ?checkoutId=...
    requestNonce: { schema: prop.string(), bodyParam: true }, // POST body field
    userId: { schema: prop.string(), bodyParam: 'user_id' }, // custom body field name
  },
});
```

- `queryParam` appends the value to the query string before any `#fragment`, keeping existing parameters and the fragment.
- `bodyParam` sends the value in a hidden-form `POST` when the iframe or popup first loads. Later `updateProps()` calls use postMessage.
- POST field names such as `submit`, `remove`, and `appendChild` do not interfere with submission or cleanup.
- `Date` values are sent as ISO strings and other object values are JSON-stringified. Functions, `undefined`, `null`, and invalid dates are skipped. To send a custom encoding, pass the encoded string as its own prop, or build the URL in a `url(props)` function with a `hostOrigins` allowlist.
- Iframe containers must be attached to the document when rendering, so a `bodyParam` POST always targets the rendered frame.
- `sendToHost` and `deliverTo` also apply to query and body parameters, matched against the pinned host URL's origin. Same-origin status is verified only after the host loads, so `deliverTo: 'same-origin'` props are never in the initial request.
- Never put credentials, bearer tokens, session identifiers, or sensitive personal data in `queryParam`. URLs leak through browser history, referrers, analytics, and server logs.

## Updating Props

`updateProps()` works before, during and after rendering. Each update runs one sequence: merge the patch, run the schemas (which apply their defaults), check that each schema accepts its own output unchanged, run the component's `validate`, resolve the URL and check its origin, commit, deliver to the host, then notify. It resolves once the update is committed and, when a live host is connected, acknowledged.

`validate` and a `url` function receive the props that the update will commit. Either one can change a prop, so ForgeFrame checks all props against their schemas again after each one, as `render()` does. The update rejects with `VALIDATION` if a schema no longer accepts its value unchanged. These extra checks add time to each update of a component with a `validate` or `url` function, mostly for large arrays.

A rejected update keeps the previous props. However, props left out of the patch are the same objects as before, so a nested change that a callback made to one of them remains. Pass a valid value for that prop to repair it. Treat props as read-only in these functions.

A patch is shallow, and `undefined` means "not supplied", the same as in the factory input:

| Patch entry for prop `x` | Consumer and host see |
|---|---|
| `x` left out | `x` unchanged |
| a value, including `null` | that value |
| `undefined`, schema has a default | the default, evaluated again (a callback default too) |
| `undefined`, optional without a default | no value: the host has no `x` key in its props or the `onProps` payload |
| `undefined`, required | the update rejects with the schema's message, and nothing changes |

In TypeScript, `updateProps()` takes a `PropsPatch`: it accepts declared props only, as the runtime does, and `undefined` only for optional and defaulted props, so resetting a required prop with an object literal or a precisely typed patch is a compile-time error, as it is in the factory input. A patch typed `Partial<Input>` still compiles and meets the runtime rejection above, as JavaScript callers do. Generic code that forwards a patch for a generic `I` types it as `PropsPatch<I, Partial<I>>`; a plain `Partial<I>` parameter no longer compiles there.

Updates run in call order across the whole lifecycle, including updates requested from a schema transform, the component's `validate`, a `url` function or a lifecycle listener:

- **Before `render()`:** `render()` waits for them, so the initial query/body parameters and bootstrap props use their result.
- **While `render()` is pending:** they wait for the render to settle. The host starts with the snapshot the render began with, then receives each update as its own `onProps` notification, and each update's `props` event fires after `rendered`. An invalid update rejects on its own; the render and later updates continue.
  - If the render fails but leaves the instance open (see [Instance Lifecycle](api-reference.md#instance-lifecycle)), the updates apply locally and the next `render()` includes them, such as a fallback `render(container, 'iframe')` after a blocked popup.
  - If the render fails in any other way, or `close()` cancels it, they reject with a `CLOSED` [`ForgeFrameError`](../../README.md#errors) whose `cause` is the render's own failure, so you can tell them apart from a later close.
- **After `close()` starts:** new and queued updates reject with `CLOSED`, without running validation or prop callbacks.
- **After the host calls `destroy()`:** they are saved without being sent, then resolve and fire `props`. If a host initializes again in that window, it starts with the latest props. Resolving therefore does not prove that a host received the update. A value that cannot be encoded, such as a cycle, is not reported by the update either; it makes the next host's `ready` reject. An update already sent when the host is destroyed still waits for an answer: if no host starts again, it rejects with `CLOSED` after up to 10 seconds, and the updates queued behind it then resolve.
- **After the page moves the iframe:** updates wait for the reloaded host, as they do when the host reloads. If it does not connect, they reject with `CLOSED` after up to 10 seconds. While the iframe is out of the document, they are saved without being sent. See [Moving the iframe](api-reference.md#instance-lifecycle).

Do not `await` an update inside code the render waits on, such as a consumer callback the host calls before it sends INIT. The update waits behind the render, so the render stalls until `initTimeout` rejects it with `INIT_TIMEOUT`. Start the update without awaiting it, or await it after `render()` resolves.

```typescript
const instance = MyComponent({ name: 'Initial', theme: 'dark' });
const rendering = instance.render('#container');
const updating = instance.updateProps({ name: 'Updated' }); // the host starts with 'Initial', then receives 'Updated'
await Promise.all([rendering, updating]);
await instance.updateProps({ theme: undefined }); // back to the schema default
```

The host receives updates through `onProps`, which returns an unsubscribe function. A subscriber registered before `ready` resolves also receives the bootstrap snapshot:

```typescript
const stop = host.onProps((newProps) => {
  console.log('Props updated:', newProps);
});
stop();
```

`newProps` has the same shape as `await host.ready`: the consumer's props, without controls. The object `ready` resolved to is updated in place as well.

The host applies updates one after another and skips none. When the consumer updates a prop on every frame, for example during a drag, a handler that takes long to repaint falls behind and shows old values for a while. Keep the newest props in the handler and repaint at most once per animation frame.

### When to subscribe

`onProps()` does not replay: an update that arrives before you subscribe never reaches the handler. Such an update can arrive soon after `ready`, for example when a callback that the host calls at startup changes a prop. Use one of these:

- Call `onProps()` before you await `ready`. The handler receives the first props, then every update.
- Call `onProps()` right after `await host.ready`, with no other `await` between. The handler receives every update.
- If you must subscribe later, read the object that `ready` resolved to at the moment you subscribe. It already has the updates you missed.

A React host subscribes late, because its effects run after the first render. Read the live object in the effect:

```tsx
import { useEffect, useState } from 'react';
import type { HostOf, HostPropsOf } from 'forgeframe';
import { LoginForm } from './login-form';

// `live` is the object that `await host.ready` resolved to.
function useHostProps(host: HostOf<typeof LoginForm>, live: HostPropsOf<typeof LoginForm>) {
  const [props, setProps] = useState(() => ({ ...live }));
  useEffect(() => {
    setProps({ ...live }); // an update may have arrived before this effect ran
    return host.onProps((newProps) => setProps(newProps));
  }, [host, live]);
  return props;
}
```

Copy the object as shown. ForgeFrame changes it in place, so React would see the same object and skip the render.

If the host asks for a value at startup, the consumer's callback can return it instead of updating a prop: `const theme = await props.onStart()`.

### How subscribers run

Subscribers run in registration order after props are committed. A subscriber added or re-registered during a notification waits for the next update, and a subscription cancelled before its turn is skipped. A stale cancellation handle cannot cancel a later registration of the same callback. Thrown errors and rejected promises are caught and logged. Async subscribers are not awaited, so they do not delay other subscribers or the update acknowledgement.

Two prop names are reserved, and `create()` and `initHost()` reject them (a definition with either name also fails to compile): `then`, because a props object with a `then` function would make `await host.ready` treat it as a promise and never settle, and `children`, so React JSX children never reach a host. A host with `props: 'unchecked'` drops fields with these names. Every other name except `__proto__`, whose value JavaScript would lose, is free, including `close` or `resize`, because host controls live on the `host` handle.

## Cross-Window Callback Values

A callback implementation may return synchronously, but calling it from the other window always returns a promise. This applies to callbacks in `await host.ready`, `onProps` snapshots, and `instance.exports`. The exported `RemoteValue<T>` type describes this remote view, including callbacks nested in objects and arrays.

Declare every signature of a generic or overloaded callback with a `Promise` return type and use an async implementation. The automatic conversion of synchronous signatures cannot preserve overloads or the relationship between argument and result types.

```typescript
// Consumer definition: the local implementation can be synchronous.
const Counter = create({
  tag: 'counter',
  url: 'https://widgets.example.com/counter',
  props: { getCount: prop.function({ args: [], returns: prop.number() }) },
});
const counter = Counter({ getCount: () => 42 });
await counter.render('#container');

// Host: use await even though getCount's local implementation returns a number.
const host = initHost(Counter, { consumerOrigins });
if (host) {
  const props = await host.ready;
  const count = await props.getCount();
}
```

Arguments and results follow the same rules as props. A `Date` arrives as a `Date`, an error as an [`Error`](#errors-and-regular-expressions), a promise as a [promise](#promises), a function arrives as a [remote function](#functions-in-arguments-and-results), an `undefined` object field is left out, an object with a `toJSON()` method sends that method's result, and a [value that cannot cross](#values-that-cannot-cross) rejects the call with `VALIDATION` and its path, such as `args.0.filters` or `result.items.2`. When an argument is refused, the callback does not run.

An `undefined` argument before another one arrives as `undefined`. Trailing `undefined` arguments are left out of the message, so the callback's `arguments.length` can be smaller than the caller's.

`RemoteValue<T>` is the type of a value as it arrives. A function returns a promise, a `Date`, a `RegExp` or a promise stays what it is, an error becomes a plain `Error`, and a value with a `toJSON()` method, such as a `URL`, becomes that method's result. A signature that already returns a promise for a value that arrives unchanged keeps its declared type, with its overloads and type parameters.

#### Click events

A click handler receives the event as its first argument, so `onClick={props.onCancel}` tries to send a DOM event to the other window. That call rejects with `VALIDATION`, even when the callback takes no arguments. Call the callback yourself:

```tsx
<button onClick={() => props.onCancel()}>Cancel</button>
```

### Functions in arguments and results

A call can pass a function, and it can return one, at any depth. The other window gets a remote function that returns a promise. With a schema, a nested function has its own checks:

```typescript
import { create, initHost, prop } from 'forgeframe';

const listener = prop.function({ args: [prop.date()] });

const Feed = create({
  tag: 'price-feed',
  url: 'https://widgets.example.com/feed',
  props: {
    subscribe: prop.function({
      args: [listener],
      returns: prop.object({ unsubscribe: prop.function({ args: [listener] }) }),
    }),
  },
});

// Consumer: keeps the host's listeners.
const listeners = new Set<(at: Date) => Promise<void>>();
Feed({
  subscribe: (next) => {
    listeners.add(next);
    return { unsubscribe: (old) => void listeners.delete(old) };
  },
});

// Host: sends a listener, and removes it later.
const host = initHost(Feed, { consumerOrigins: ['https://shop.example.com'] });
if (host) {
  const { subscribe } = await host.ready;
  const onPrice = (at: Date) => console.log(at.toISOString());
  const { unsubscribe } = await subscribe(onPrice);
  await unsubscribe(onPrice);
}
```

- **Identity:** the same function arrives as the same remote function while the other window still holds it, so `unsubscribe(onPrice)` above finds the listener. Share one schema between the two arguments, as `listener` does here. A function sent under two schemas arrives as two functions.
- **Lifetime:** a remote function works for as long as your code holds it. When the browser collects it as garbage, ForgeFrame tells the window that owns the function, which can then collect its own. There is nothing to release by hand.
- **End of the session:** when the instance closes, or the host is destroyed or reloads, both windows drop these functions, and copies reject with `CLOSED`. A callback that finishes after that has its result discarded.
- **Limit:** a window holds at most 500,000 functions for the other one at a time, apart from the 500 of [props and exports](#callback-capacity). A call that would pass the limit rejects with `CAPACITY`, and no held function is dropped. In practice only code that keeps every function it receives gets there, because the browser collects the others long before.
- **A cycle between windows is not collected.** When a listener uses its own `unsubscribe`, each window holds a function that keeps the other one alive. Both stay until the session ends, so many such subscriptions in a long session add up.

Functions also cross in [calls between widgets](host-api.md#calls-between-widgets), which the page relays, with a limit of 100,000 for each pair. The same limit applies when a page passes one widget's function on to another widget.

### Checked callbacks

`prop.function({ args, returns })` declares what a callback takes and returns. The types come from the schemas, and every call from the other window is checked:

```typescript
import { create, initHost, prop } from 'forgeframe';

const PaidCheckout = create({
  tag: 'paid-checkout',
  url: 'https://widgets.example.com/checkout',
  props: {
    onPaid: prop.function({
      args: [prop.object({ transactionId: prop.string() })],
      returns: prop.boolean(),
    }),
  },
});

// Consumer: `payment` is typed and already checked.
PaidCheckout({ onPaid: (payment) => payment.transactionId !== '' });

// Host: `accepted` is typed and already checked.
const host = initHost(PaidCheckout, { consumerOrigins: ['https://shop.example.com'] });
if (host) {
  const { onPaid } = await host.ready;
  const accepted = await onPaid({ transactionId: 'TXN_123' });
}
```

- **`args` is required.** Use `args: []` for a callback without arguments.
- **Without `returns`** the callback gives no result. Whatever it returns is dropped before it leaves its window, and the call resolves to `undefined`. A returned promise is still awaited, and an error still rejects the call.
- **Arguments** are checked in the window that owns the callback, before it runs. A wrong, missing or extra argument rejects the call with `VALIDATION`, and the callback never runs. An argument can be left out when its schema accepts `undefined`.
- **The result** is checked in the calling window, before its promise resolves. A bad result rejects the call with `VALIDATION`, but the callback has already run. Do not retry a payment or another one-time action because of this error.
- **A callback that throws** rejects the call with its own error, as without schemas.
- **Each window uses its own definition**, never one from a message. A window that declares no schemas checks nothing, so give both windows the same component definition.
- **Changing a callback later:** a page that still runs the old definition, such as a tab opened before you deployed, rejects a call with one more argument, even an optional one. Add an optional field to an argument that is a `prop.object()` instead, which keeps fields it does not know unless it is `strict()`.

Each `args` entry and `returns` accepts any synchronous [Standard Schema](#using-standard-schema-libraries), and the types are inferred from them. The receiving side gets the schema's output, so defaults and `.trim()` apply. As for props, a schema must accept its own output unchanged.

Checks run on the values as they arrive, so check a date with `prop.date()`.

**Nested callbacks** are checked inside `prop.object()`, `prop.array()`, `prop.tuple()` and `prop.record()`. `prop.union()` refuses a promise, and a function with `args` or `returns`, when the schema is created, because the branch that it belongs to can be ambiguous. Callbacks inside another library's object schema are not checked.

**Unchecked callbacks** use `prop.function.unchecked<T>()`, which types a callback without checking its calls. ForgeFrame then checks only that the prop is a function, so treat the arguments and the result as untrusted input. `prop.function()` without `args` does not compile, and throws `VALIDATION` in plain JavaScript.

**Exported methods** work the same way with the roles swapped: declare them in the component's `exports` schema, and the host checks the arguments while the consumer checks the results. A host started without its component, `initHost({ props, consumerOrigins })`, has no exports schema, so it does not check arguments.

### Saved callbacks

The host gets one function for each top-level callback prop, and keeps it for the whole host session. `await host.ready`, the live props object and every `onProps` snapshot hold that same function, and it always calls the consumer's latest callback. A copy that the host saved therefore keeps working when the consumer passes a new function, as a React consumer with an inline callback does on every render:

```typescript
import { create, initHost, prop } from 'forgeframe';

const Checkout = create({
  tag: 'checkout',
  url: 'https://widgets.example.com/checkout',
  props: { onSuccess: prop.function({ args: [prop.string()] }) },
});

const host = initHost(Checkout, { consumerOrigins: ['https://shop.example.com'] });
if (host) {
  const { onSuccess } = await host.ready;
  // Later, after any number of updates: calls the consumer's current onSuccess.
  await onSuccess('TXN_123');
}
```

- **Rejected updates:** the function keeps calling the callback from the last accepted props.
- **Removed or `null` props:** a saved copy rejects with `CLOSED`. It works again when the consumer passes a callback again.
- **Calls in progress:** a call settles with the callback it started on, even if an update replaces or removes that callback meanwhile.
- **Change detection:** the function is the same before and after an update, so comparing it does not show that the consumer passed a new one.
- **Host reload:** the new document gets its own functions. Copies from a destroyed host reject with `CLOSED`.

**Nested callbacks are different.** A callback inside an object or array, such as `props.config.onSave` or `props.handlers[0]`, is tied to the function the consumer passed. Once an update replaces that function, a saved copy rejects with `CLOSED`. Read nested callbacks from the props object at each call. The same applies on the consumer to methods in `instance.exports` when the host exports again.

### How long remote calls wait

Remote calls have no timeout while the other window is open. A call waits until the callback in the other window settles, so a slow asynchronous step such as a payment confirmation is never reported as failed while it is still running. The call rejects only:

- with the callback's own error (an error whose `message` is not a string arrives with it converted to one), or
- when the connection ends: the instance closes, the host is destroyed, or the host document reconnects. After the host is destroyed, calls to its exports reject until a host initializes again in that window.

A call can also lose its answer because the other window went away without teardown. It then rejects with `CLOSED`, after a wait that depends on what happened:

| Other window | The call rejects within about |
|--------------|-------------------------------|
| Already closed, or its iframe already removed, when the call started | 1 second |
| Closed, or its iframe removed, while the call was running | 11 seconds |
| Navigated to another page | 20 seconds |

The longer waits come from a check that runs every 10 seconds while a call is pending and asks whether the other window still answers. The 1-second wait exists because a window that called `window.close()` can still answer for a moment. If it stays alive longer and its callback is slow, the call rejects although the callback may still finish.

A callback that blocks its window long enough to miss that check, for example with `confirm()` or a long synchronous loop, cannot answer the check either. The call then rejects with `CLOSED` although the callback may still finish. Use an asynchronous dialog instead, and treat `CLOSED` as an unknown outcome.

To bound a wait, race the call with your own timer, and remember that the callback may still finish in the other window.

## Callback Capacity

Each delivered props or exports snapshot can hold up to **500 distinct callbacks**; a callback used in several fields counts once, or once per definition when the fields declare different [`args` or `returns` schemas](#checked-callbacks). Functions in the arguments and results of calls have [their own limit](#functions-in-arguments-and-results). A larger snapshot is rejected with `CAPACITY`, and callbacks already delivered stay callable. After the other window acknowledges a snapshot, callbacks missing from it are retired. The host's [saved top-level callbacks](#saved-callbacks) move to the new snapshot first, so they never call a retired one.

During an update, the previous snapshot stays callable while new references are staged:

- If serialization fails, only the new registrations are removed.
- If delivery fails, the host may already have installed the new snapshot, so old and possibly delivered references both stay callable in a **1,000-reference recovery pool**. The consumer's committed props are not rolled back. An update that the host refuses with `VALIDATION` is different: the host keeps its snapshot, so only the old references stay callable.
- When that pool is full, new callbacks are rejected until an acknowledged retry that reuses retained callbacks, a new host session, or teardown frees capacity.

Peer discovery has a separate cumulative limit of **500 references** per requesting host session. Repeated discovery reuses retained identities and keeps peer snapshots the host already holds. A discovery that would exceed the limit is rejected as a whole. Reconnection clears old relay identities, and a peer that replaces its exports retires its original callbacks.
