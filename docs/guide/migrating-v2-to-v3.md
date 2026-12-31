---
name: guide/migrating-v2-to-v3
title: Upgrading from v2 to v3
desc: Upgrading from any 2.x version to v3, with a prompt for coding agents, every change, and what to send instead of each value that v3 rejects.
tags: []
sources: []
created: 2026-12-29T23:52:09Z
updated: 2026-12-30T14:19:51Z
---

# Upgrading from v2 to v3

This guide covers every change from ForgeFrame 2.x to 3.x. If you use a 1.x or later 0.x version, apply [Upgrading to v2](migrating-v1-to-v2.md) first, then this guide; you do not need to install 2.x in between. From 0.0.15, use [Upgrading from 0.0.15 to v3](migrating-v0-to-v3.md) alone.

Version 3 does three things:

- **Callbacks carry real values.** Arguments and results can hold a `Date` or a function, as props can.
- **Skipping a check is a choice you write down.** An unchecked callback or host now says so in the code.
- **Mistakes fail with an error.** An undeclared prop, a misspelled option or a value that JSON would damage now rejects, with its name in the message. In 2.x each of them was silently dropped or changed.

## Check click handlers first

This is the change most likely to break a working page, and TypeScript often does not report it. A widget that passes a callback prop straight to a click handler also passes the click event to it:

<!-- readme-check: skip -->
```tsx
// Rejects in v3: the click event becomes the callback's argument
<button onClick={props.onCancel}>Cancel</button>

// Works in v2 and v3
<button onClick={() => props.onCancel()}>Cancel</button>
```

An event cannot cross to another window. In 2.x a native DOM event arrived as `{ isTrusted: true }`, so nobody noticed it. In v3 the call rejects with `VALIDATION`, the callback does not run, and the message shows the fix:

```text
Cannot send a DOM event at args.0. A click handler such as onClick={props.onCancel} passes its event to the callback; write onClick={() => props.onCancel()} instead.
```

Search the host for every place that hands over a callback without calling it, in all these forms:

- `onClick={props.onCancel}`, and the same with `onSubmit`, `onChange` and other handlers
- `button.addEventListener('click', props.onCancel)`
- `button.onclick = props.onCancel`
- `@click="onCancel"` in Vue, `on:click={onCancel}` in Svelte, and the same in other frameworks
- a component of your own that receives the callback and passes it on to a handler

If the callback is optional, write `() => props.onCancel?.()`.

Search the consumer too, for methods from `instance.exports` that are used this way. A callback that takes no arguments, declared with `args: []`, is affected as well.

A callback that receives an `Error`, such as `props.onError(error)`, now sends an `Error` with its message, and with the name and the code in `cause`. In 2.x only the fields that your code had added arrived, such as `code`, and often that was `{}`. So on the other side, **read the code of such an error from `error.cause`**, and send any other field as plain data: `props.onError({ message: error.message, declineReason: error.declineReason })`. Code that sends `{ name: error.name, message: error.message }` can stay as it is. See [Errors and regular expressions](props.md#errors-and-regular-expressions).

Nothing reports the old form. Do not replace `error.code` everywhere. An error from ForgeFrame itself, for example from `render()`, still has its code in `error.code`:

```typescript
import { ForgeFrameError, type RemoteErrorCause } from 'forgeframe';

function codeOf(error: Error) {
  // ForgeFrame's own errors, such as POPUP_BLOCKED, keep their code here
  if (error instanceof ForgeFrameError) return error.code;
  // An error that the other window sent
  return (error.cause as RemoteErrorCause | undefined)?.code;
}
```

## Upgrade with a coding agent

Paste this prompt into your coding agent, in the project that uses ForgeFrame. If the consumer and the host are in separate projects, run it in each one.

```text
Upgrade this project from ForgeFrame 2.x to the latest ForgeFrame 3.x.

Read this guide in full before you edit anything, and follow it:
https://raw.githubusercontent.com/jshsmth/forgeframe/main/docs/guide/migrating-v2-to-v3.md
The current API is described in the README, and in these pages when you need
more detail:
https://raw.githubusercontent.com/jshsmth/forgeframe/main/README.md
https://raw.githubusercontent.com/jshsmth/forgeframe/main/docs/guide/props.md
https://raw.githubusercontent.com/jshsmth/forgeframe/main/docs/guide/host-api.md
https://raw.githubusercontent.com/jshsmth/forgeframe/main/docs/guide/typescript.md
If you cannot open the guide, stop and tell me. Do not work from memory.

1. Find the installed ForgeFrame version in the lockfile. If it is not 2.x,
   stop and tell me: another guide applies.
2. Find every use of ForgeFrame: component definitions, factory calls,
   updateProps(), render(), initHost(), host.export(), instance.exports, React
   wrappers, tests, mocks and type declarations. Run the type checker, the
   linter and the tests now, and keep the results to compare.
3. Tell me which sides this project has: the consumer (calls create() and
   render()), the host (calls initHost()), or both.
4. Search for callbacks that are passed to an event handler without being
   called, such as onClick={props.onCancel},
   addEventListener('click', props.onCancel) or @click="onCancel". Follow
   each callback through your own components too. Change each one to
   () => props.onCancel(), or () => props.onCancel?.() if it is optional. The
   type checker does not find these.
   Errors, promises and regular expressions can cross in v3. Leave code that sends
   { name: error.name, message: error.message } as it is. Where an Error itself is
   sent, find what the other side reads from it: error.code becomes the code in
   error.cause, and any other field of the error must be sent as plain data.
   Nothing reports the old form. Change only code that reads an error from the
   other window: ForgeFrame's own errors, such as POPUP_BLOCKED, keep
   error.code.
5. Install the latest 3.x. Keep the way the project writes versions, such as
   an exact version. Then work through the guide's upgrade checklist.
6. For each prop.function<T>() and prop.function(), write the args and returns
   schemas from the real calls, as "Write schemas for what really arrives" in
   the guide says. Do not trust the TypeScript type alone. A schema that is too
   strict rejects the call, and a paid order can then be lost. In particular:
   - an argument that reports a payment or another finished action, or that you
     cannot be sure of: prop.any<T>(). List each one
   - a string type that can really be a Date:
     prop.union(prop.date(), prop.string())
   - a call that leaves an argument out: .optional() on that argument
   - a callback that may return nothing, or not every field: .optional() there,
     if the caller can do without it. Keep it required if the old code failed
     without it
   - a callback that could be null before, as inside a prop.any():
     .nullable().optional()
   If any caller uses the result, add returns, or the result is dropped.
   Find callbacks inside a prop.any() too, such as one attributes prop that
   holds onSuccess and onError. Declare each of them in create(), as "Callbacks
   inside prop.any()" in the guide shows.
7. Look at what every callback and exported method sends and returns. Find each
   value in the guide's "Values that v3 rejects" table, and each Date that the
   other side reads as a string. Leave a value that is sent as a string on
   purpose. If other companies write the callbacks, keep sending text for each
   Date, with date.toJSON(), and list it: toISOString() throws on an invalid
   date. Where the code passes on an options object or a result from other
   people, copy only the fields that are used. Change tests and mocks that
   return a date string where a Date now arrives: they keep passing while the
   real page breaks.
   Do the same for every class instance in props, exports, arguments and
   results. One without enumerable fields of its own, such as one whose fields
   are all #private, rejects: send a plain object, or add a toJSON() method to
   its class. One with public and private fields sends only the public ones,
   without an error: list each of these for me.
8. Run the same checks again. If you can run a browser, also check render, a
   prop update, each callback, and close.

Rules:
- Use props: 'unchecked' or consumerOrigins: '*' only where the old code
  already accepted everything, and list each place.
- Do not silence an error about a value that cannot be sent, such as a Map or a
  click event, with prop.any() or a try/catch. Fix the value.
- Keep the project's behavior the same. Do not refactor unrelated code. If you
  find a bug that was there before the upgrade, report it and leave it. One
  exception: where the host saves a callback from inside an object or array,
  also in React state, read it at each call from the object that host.ready
  resolved to, as "Callbacks inside prop.any()" in the guide shows.
- Do not hide problems with any, type assertions, @ts-ignore, or skipped or
  deleted tests.
- Do not deploy or publish. A 3.x side cannot connect to a 2.x side, so both
  sides must be released together.

When you finish, tell me what you changed, what you checked and what you could
not check, and what the other side must change if it is not in this project.
```

## Upgrade consumer and host together

ForgeFrame 3 uses protocol 4, and a 3.x window does not talk to a 2.x one. Install the same 3.x version in both projects, rebuild both, and deploy them together. If you cannot, serve the v3 host at a new URL and point the v3 consumer at it, while 2.x consumers keep using the old URL.

A mixed pair never starts, and sends no props:

| Consumer | Host | In the host | In the consumer |
|---|---|---|---|
| 2.x | 3.x | `initHost()` throws `VERSION_MISMATCH` and says to upgrade both sides to ForgeFrame 3 together | `render()` rejects with `INIT_TIMEOUT` after `initTimeout` |
| 3.x | 2.x | `initHost()` throws `VERSION_MISMATCH` and says to upgrade the host | `render()` rejects with `INIT_TIMEOUT`, and the message says to check that both sides run the same major version |

A page that was open during the deploy keeps its old consumer code. If it opens the new host, it fails as the first row describes until the visitor reloads.

Within 3.x, this stays easier: every 3.x version uses protocol 4, so two different 3.x versions work together.

## Upgrade checklist

Fix the definitions before you look at errors about the type `never` in other files: most of those disappear with them.

1. Run the type checker and the tests, and keep the results. Then install the latest 3.x on both sides: `npm install forgeframe@3`. A range such as `^2.7.0` does not move to 3.x by itself.
2. [Fix callbacks that are passed straight to event handlers, and code that reads the `code` of an error](#check-click-handlers-first).
3. [Give every callback and exported method `args`, or mark it unchecked](#callback-definitions), and add `returns` to each one whose result is used. [Write the schemas for what really arrives](#write-schemas-for-what-really-arrives), or a payment can get lost. Declare [callbacks inside `prop.any()`](#callbacks-inside-propany) too.
4. [Pass `props` to `initHost()`](#hosts-without-a-component) if it does not get a component.
5. [Remove or declare props that the component does not know](#undeclared-props-and-unknown-options), and fix unknown options.
6. [Change code that reads a `Date` as a string](#what-calls-carry), and check code that relied on `null` for `undefined`.
7. [Replace values that v3 rejects](#values-that-v3-rejects).
8. [Update types](#types) that describe callbacks or `InitHostOptions`, and the tests. A mock that returns a date as a string keeps passing while the real page gets a `Date`.
9. Test both sides together, with a payment or whatever your widget is for: success, failure, cancel, a prop update and popups if you use them.
10. [Release both sides together](#upgrade-consumer-and-host-together), or serve the v3 host at a new URL.

## All changes at a glance

| Old form | New form | What to do |
|---|---|---|
| `onClick={props.onCancel}` | `onClick={() => props.onCancel()}` | Call the callback inside the handler |
| `prop.function<(user: User) => void>()` | `prop.function({ args: [userSchema] })` | Write schemas for the arguments |
| `prop.function<(id: string) => boolean>()` | `prop.function({ args: [prop.string()], returns: prop.boolean() })` | Add `returns` when the caller uses the result |
| `prop.function()` or `prop.function<T>()`, kept as it is | `prop.function.unchecked<T>()` | Use it when you do not want checks |
| `prop.function({ returns })` | `prop.function({ args: [], returns })` | Add `args`; `[]` means no arguments |
| `prop.function({ args })` with a result that is used | `prop.function({ args, returns })` | Add `returns`; without it the result is dropped |
| `initHost({ consumerOrigins })` | `initHost({ props: 'unchecked', consumerOrigins })` | Better: pass the component or its prop definitions |
| `Widget({ titel: 'Hi' })`, silently dropped | Rejects: `titel` is not declared | Fix the name, declare the prop, or remove it |
| `create({ ..., dimension: {} })`, silently ignored | Throws and suggests `dimensions` | Fix or remove the option |
| `prop.string().pattern('^a')`, which accepted every text | Throws when the schema is created | Pass a regular expression: `/^a/` |
| `onPick(date.toISOString())` with `args: [prop.string()]` | `onPick(date)` with `args: [prop.date()]` | Send the `Date`. If other companies wrote the callback, keep sending the string: `date.toJSON()` gives what 2.x sent, also for an invalid date, where `toISOString()` throws |
| `onPick(date)` with `args: [prop.string()]` | Rejects: expected string | Change the schema to `prop.date()` |
| `onLoad(undefined, 1)` arrived as `(null, 1)` | Arrives as `(undefined, 1)` | Check for `undefined`, or send `null` |
| `onError(error)` arrived as `{}`, or with only the fields you had added, such as `code` | Arrives as an `Error`; its name and code are in `cause`, and other fields stay behind | Read the code from `error.cause`, and send other fields as plain data. `{ name: error.name, message: error.message }` still works |
| `onFilter(new Set(ids))` arrived as `{}` | Rejects | Send `[...ids]` |

## Callback definitions

`prop.function()` needs `args`. TypeScript rejects the old forms, and plain JavaScript gets this error when the schema is created:

```text
prop.function() needs an args list. To check calls, use prop.function({ args: [...schemas], returns: schema }), with args: [] for no arguments. To accept any call without checks, use prop.function.unchecked().
```

<!-- readme-check: skip -->
```typescript
// v2: typed, but not checked
const props = {
  onLogin: prop.function<(user: { id: number }) => void>(),
  canClose: prop.function<() => boolean>().optional(),
};
```

```typescript
// v3: typed from the schemas, and checked
const props = {
  onLogin: prop.function({ args: [prop.object({ id: prop.number() })] }),
  canClose: prop.function({ args: [], returns: prop.boolean() }).optional(),
};

// v3: typed, but not checked
const uncheckedProps = {
  onLogin: prop.function.unchecked<(user: { id: number }) => void>(),
};
```

The same change applies to `prop.function()` inside an `exports` schema. Most exported methods need `returns`.

A checked callback is stricter than an unchecked one:

- **An extra argument rejects the call.** `args: []` accepts no argument at all.
- **An argument that callers may leave out** needs an optional schema.
- **Without `returns` there is no result.** The window that owns the callback drops what it returns, and the caller gets `undefined`. In 2.x the result was sent, unchecked. A returned promise is still awaited, and an error still rejects the call.
- **An object keeps fields that its schema does not list,** unless it is `strict()`. The fields of the schema come first, in its order, so do not sign, hash or compare `JSON.stringify(value)`.

[Checked callbacks](props.md#checked-callbacks) has the full rules. To keep an interface that you wrote by hand, check the definitions against it as [Typing definitions from an interface](typescript.md#typing-definitions-from-an-interface) shows.

### Write schemas for what really arrives

When a call does not fit its schemas, it rejects. For wrong arguments, **the callback does not run**: if that callback is `onSuccess`, the customer has paid and the shop never hears of it. Do not copy the schemas from your TypeScript types without looking at the real calls, because nothing compared those types with the values.

**For a callback that reports a payment or another finished action, use `prop.any<T>()` for its argument**, unless the host has checked the values before it calls. It keeps the type and accepts every value except `undefined`, so the report still arrives, as it did in 2.x. The callbacks inside `prop.any()` below show it.

Where you do write a full schema, these are the usual traps:

- **A field from a server can be missing, `null` or another type.** In `onSuccess({ id, createdAt: body.paidAt })`, `body` comes from `response.json()`, so TypeScript never checked it. `.optional()` allows only a missing field. Use `prop.any<string>().optional()` for a field like this, or check the answer before you call.
- **A `Date` can be typed as `string`.** Dates arrived as text in 2.x, so the type often says `string` where the other side sends a `Date`. Accept both with `prop.union(prop.date(), prop.string())`.
- **A `Date` can be invalid.** `new Date(body.paidAt)` is one when the server leaves `paidAt` out. `prop.date()` rejects it, and `toISOString()` throws. `prop.any<Date>()` accepts it.
- **A callback can return nothing.** If the caller uses the result but can do without it, write `returns: schema.optional()`, or the call rejects with `result: Required` after the callback has run. For a callback that may return `null`, write `.nullable().optional()`. The same holds for each field of the result. If the caller cannot do without it, keep it required: a host that asks before it charges a card must not go on without the answer.
- **A callback can be `null`.** `.optional()` accepts only `undefined`, so `onError: null` rejects the whole render. Write `.nullable().optional()` where the old definition accepted `null`, as every `prop.any()` did.
- **A callback can return a promise.** Give `returns` the schema of the value, not `prop.promise()`: the result is awaited first.
- **An argument can be left out.** Make its schema `.optional()`.

```typescript
interface Payment { id: string; createdAt?: Date | string }

const props = {
  onSuccess: prop.function({ args: [prop.any<Payment>()] }),
  onBeforePay: prop.function({
    args: [prop.any<Payment>()],
    returns: prop.object({ approved: prop.boolean().optional() }).optional(),
  }).optional(),
};
```

Arguments are checked in the window that owns the callback, and results in the window that calls it. A host that is started with `initHost({ props, consumerOrigins })` still has to write `args`, but they only give the types: the consumer's definition does the check. Its `returns` does check the result.

### Callbacks inside `prop.any()`

A callback inside a `prop.any()`, such as `attributes: { onSuccess, onCloseModal }` in one prop, is unchecked, so its result is sent as well. A callback can return something by accident:

<!-- readme-check: skip -->
```typescript
onSuccess: (txn) => fetch('/save', { method: 'POST', body: txn.id }),
```

In 2.x the host received `{}` and went on. In v3 the callback runs, and then the host's call rejects because a `Response` cannot be sent. A host that awaits `onSuccess` before it closes the form then stops there, after a successful payment. If other people write these callbacks, you cannot find them by searching your own code.

Declare the callbacks in `create()` on the consumer side. Declaring them only in the host's `initHost()` does not help, because the consumer sends the result. If both sides share one definition, both have them.

```typescript
interface Payment { id: string }
interface CloseResult { reason: string }

const props = {
  attributes: prop.object({
    locale: prop.any<string | null>().optional(),
    onSuccess: prop.function({ args: [prop.any<Payment>()] }).nullable().optional(),
    onCloseModal: prop.function({ args: [prop.any<CloseResult>().optional()] }).nullable().optional(),
    onBeforePay: prop.function({
      args: [prop.any<Payment>()],
      returns: prop.any<{ approved: boolean }>().optional(),
    }).nullable().optional(),
  }).nullable().optional(),
};
```

- **List every callback, and every argument that the host sends.** An extra argument rejects the call; `.optional()` allows a call without it.
- **`.nullable().optional()`** keeps accepting `onSuccess: null` and `attributes: null`, as `prop.any()` did. Without `.nullable()`, a shop that passes one `null` callback cannot open the form. `prop.any()` also accepted `false`, as in `onError: debug && log`; if other people write the options, pass on only the callbacks that are functions.
- **Without `returns`, the result is dropped.** That is what you want for `onSuccess`. Add `returns` where the host uses the result, as `onBeforePay` shows, with `.optional()` if a callback may return nothing.
- **Other fields**, such as `locale`, still arrive when you do not list them, but TypeScript then refuses to pass them.
- **In the host, read a nested callback at each call** from the object that `host.ready` resolved to, which ForgeFrame keeps up to date. A copy, for example in React state, rejects once the shop updates the prop. That can happen inside `onSuccess`, and the form then stays open after a payment:

<!-- readme-check: skip -->
```typescript
const live = await host.ready;

await live.attributes?.onSuccess?.(payment);
// The shop may have passed new callbacks meanwhile, so read `live` again
await live.attributes?.onCloseModal?.({ reason: 'paid' });
```

## Hosts without a component

`initHost(Component, { consumerOrigins })` has not changed, and neither has `initHost({ props: { ... }, consumerOrigins })`. A host that passes neither used to accept every field without validation. Now it throws until you say that you want this:

```typescript
// Before: initHost({ consumerOrigins: ['https://shop.example.com'] })

// v3: keep accepting every field, unvalidated
initHost({ props: 'unchecked', consumerOrigins: ['https://shop.example.com'] });

// v3: better, validate what arrives
initHost(PaymentForm, { consumerOrigins: ['https://shop.example.com'] });
```

## Undeclared props and unknown options

| Area | v2 | v3 | What to do |
|---|---|---|---|
| A prop that the component does not declare, passed to the factory | Dropped | `render()` rejects with `VALIDATION` and names the prop | Declare it, fix its name, or remove it. A key whose value is `undefined` is still ignored |
| The same in `updateProps()` | Dropped | The update rejects, and the previous props stay | The same |
| Lifecycle props from v1, such as `onRendered` or `onClose` passed to the factory | Ignored | Rejected as undeclared | Use `instance.event.on('rendered', fn)` |
| React wrapper: `data-*`, `aria-*`, `children` or any other extra prop | Dropped | `onError` gets the `VALIDATION` error, and the wrapper shows it | Put them on an element around the wrapper. The wrapper's own props, such as `onRendered`, `onError`, `onClose`, `className` and `style`, stay as they are |
| Spreading a larger object into a component, such as `Widget({ ...user })` | Extra fields dropped | Rejected | Pick the fields that the component declares |
| An unknown `create()` option | Ignored | Throws `VALIDATION`, such as `create() has no option "dimension". Did you mean "dimensions"?` | Fix or remove it |
| An unknown option in the third argument of `render()` | Ignored | Rejects in the same way | Fix or remove it |
| `NaN`, `null`, another type or an unknown field in `dimensions` or `resize()` | Reported success, and the size was cleared or did not change | Rejects with `VALIDATION`, such as `host.resize() height must be a CSS string or a finite number` | Pass `width` and `height` as CSS strings or finite numbers. Check a measurement before you use it |
| A field that the host does not declare | Dropped | Still dropped, without an error | None. It lets two 3.x versions work together |

## What calls carry

Arguments and results of callback props and exported methods now follow the rules that props already had. This holds for checked and unchecked callbacks.

| Value in a call | v2 | v3 | What to do |
|---|---|---|---|
| `Date` | An ISO string | A `Date` | Remove conversions such as `new Date(value)`, which still work on a `Date`. Change `prop.string()` to `prop.date()` where the caller sends a `Date`. Code that calls string methods on it, such as `value.slice(0, 10)`, breaks |
| Function | `null`, or a missing field | A function that returns a promise | Nothing breaks. You can now pass a progress callback or return an unsubscribe function. See [Functions in arguments and results](props.md#functions-in-arguments-and-results) |
| `undefined` before another argument | `null` | `undefined` | Check for `undefined`; a default parameter value now applies |
| Trailing `undefined` arguments | `null`, or left out for a checked callback | Left out | Do not rely on `arguments.length` |
| `undefined` as an array entry, or a hole in an array | `null` | The call rejects, as it already did in props | Send `null` and accept it with `.nullable()` |
| `undefined` as an object field | Left out | Left out | None |
| An object with `toJSON()`, such as a `URL` | The result of `toJSON()` | The same | None |
| `BigInt` or a cycle | Rejected | Rejected | None |
| A function in a call to a peer's exports | `null`, or a missing field | A function that returns a promise | Nothing breaks. See [Calls between widgets](host-api.md#calls-between-widgets) |
| A function under a key that a `strict()` object does not list | The key was lost, so the check passed | The call rejects | List the key, or do not send it |

A function that you pass in a call stays available for as long as the other window keeps it. ForgeFrame frees it after that. If one side holds 500,000 of them at once, the next call that passes one rejects with `CAPACITY`, and the ones already sent keep working. See [Functions in arguments and results](props.md#functions-in-arguments-and-results) for the one pattern that keeps them longer than needed.

## Values that v3 rejects

In 2.x these values crossed and arrived damaged, mostly as `{}` or `null`. In v3 they reject with `VALIDATION` and the path of the value, such as `Cannot send a value at args.0.tags: Set does not survive JSON. Send plain data, a Date or a function instead.`

The rule covers props, exports, arguments and results, at any depth, under `prop.any()` too. A prop with `sendToHost: false` may still hold any of them.

| Value | What arrived in 2.x | Send instead |
|---|---|---|
| A native DOM event | `{ isTrusted: true }` | Nothing, or the fields you need. See [Check click handlers first](#check-click-handlers-first). A React event was usually rejected in 2.x already, because it contains a cycle |
| `Map` | `{}` | `Object.fromEntries(map)`, or `[...map]` when keys are not strings |
| `Set` | `{}` | `[...set]` |
| `Blob`, `File` | `{}` | A Base64 string, or a URL that the other window can fetch |
| `ArrayBuffer`, `SharedArrayBuffer`, `DataView` | `{}` | A Base64 string, or an array of numbers |
| Typed arrays, such as `Uint8Array` | `{ 0: 1, 1: 2 }` | `[...array]`, or a Base64 string |
| `FormData`, `URLSearchParams`, `Headers` | `{}` | `Object.fromEntries(value)`; for `FormData`, handle files separately |
| `Request`, `Response`, streams | `{}` | The data you read from it |
| A DOM node | `{}` | The data the other window needs, such as `input.value` |
| `AbortSignal`, `MessagePort`, `FileList`, iterators such as `map.values()`, `WeakMap`, and any other built-in object without fields of its own | `{}` | The data the other window needs, such as `[...map.values()]` |
| A class instance without enumerable fields of its own, such as one whose fields are all `#private`, and an empty instance | `{}` | A plain object with the data, or add a `toJSON()` method to the class |
| `NaN`, `Infinity`, `-Infinity` | `null` | `null`, with a schema that accepts it |
| A symbol | `null`, or a missing field | A string |
| `undefined` as an array entry in a call | `null` | `null`, with `.nullable()` |

An object with its own `toJSON()` method sends that method's result, so a class that extends one of these can choose what crosses.

An instance with public and private fields still sends only the public ones, as in 2.x. ForgeFrame cannot see the private ones, so no error says that they are missing. Add a `toJSON()` if the other side needs them.

An `Error`, a `DOMException`, a `RegExp` and a `Promise` arrived as `{}` in 2.x, or with only the fields you had added to them, and cross in v3; see [Errors and regular expressions](props.md#errors-and-regular-expressions) and [Promises](props.md#promises). An error with a `toJSON()` method, such as one from Axios, used to arrive as that method's result. It now arrives as an `Error` with only its message, name and code. If the other side reads more, pass `error.toJSON()`, and first check what it gives away.

Plain data that happens to look like ForgeFrame's internal markers still arrives as plain data. If your own code reads or writes raw ForgeFrame messages, stop: the format changed.

## Types

| Area | v2 | v3 | What to do |
|---|---|---|---|
| `RemoteValue<T>` | A `Date` in a result became `string`, and a function became `undefined` | A `Date` stays a `Date`, and a function returns a promise | Update annotations that said `string` |
| Parameters of a remote function | A `Date` or a function did not compile | Both compile. A function that you pass may be synchronous or `async` | Remove casts that you added |
| A function that your callback receives as an argument | Not possible | Typed as returning a promise | `await` it |
| Checked callback without `returns` | The result was `unknown` | The result is `void` | Add `returns` |
| `InitHostOptions<P>` | One type for both forms of `initHost()`, with an optional `props` | `InitHostOptions` is for `initHost(Component, options)` and has no `props`. `InitHostOptionsWithProps<P>` is for `initHost({ props, consumerOrigins })` and requires it | Use the type of the form you call |

## New in v3

- **Back/forward cache events.** Instances and hosts emit `cached` and `restored` when the browser keeps the page for the Back button and shows it again. Calls and updates that were open then now finish; in v2 a call could wait forever. See [the back/forward cache](advanced.md#the-backforward-cache).

- **Error details.** When a callback or an exported method throws, `error.cause` now holds the original error's `name`, and its `code` when that is a string or a finite number. In v2 only the message arrived. The same holds for `host.reportError()`. The other site can read them, so put nothing private in a name or a code. See [Errors](../../README.md#errors).

- **Host defaults.** A host can declare a prop with a default before the consumer knows the prop. In v2 that host failed to start. See [Defining props](props.md#defining-props).

- **Promises as values.** A promise inside a prop, an export, an argument or a result arrives as a promise, and `prop.promise(schema)` checks its value. See [Promises](props.md#promises).

- **Functions in calls between widgets.** The arguments and results of a [peer's](host-api.md#peer-discovery) exported methods can hold functions and promises. See [Calls between widgets](host-api.md#calls-between-widgets).

- **Errors and regular expressions as values.** Both cross in props, exports, arguments and results, and `prop.error()` and `prop.regexp()` check them. See [Errors and regular expressions](props.md#errors-and-regular-expressions).

- **Loading events.** Instances emit `prerender` when the loading content is about to show and `prerendered` when it is in place. v1 had events with these names, before `render`; now `render` comes first. See [Events](../../README.md#4-handle-events).

- **Automatic width.** `autoResize` also takes `{ height, width, element }`, to follow the content's width or one element. `true` still means the height only. The border and padding of the iframe are now added to the size, so you no longer need an element around it for them. See [Sizing the iframe to its content](host-api.md#sizing-the-iframe-to-its-content).

- **Popup position.** `popupFeatures: { left, top }` places a popup on the screen. Without it, the popup is centered as before. See [Popup position](advanced.md#popup-position).

- **The consumer's window.** `host.getConsumerWindow()` returns the verified window of the embedding page, for messages of your own. See [The consumer's window](host-api.md#the-consumers-window).

## What did not change

- `create()`, `render()`, `updateProps()`, `close()`, events, error codes, defaults, the sandbox, origin rules and React wrappers keep their v2 behavior, apart from the changes above.
- The limit of 500 callbacks for props and exports.
- A saved top-level callback still calls the consumer's latest function, and a saved nested callback still rejects once an update replaces it.
- Browser and TypeScript requirements.
