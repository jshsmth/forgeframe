---
name: guide/migrating-v0-to-v3
title: Upgrading from 0.0.15 to v3
desc: Going straight from ForgeFrame 0.0.15 to v3, with a complete before and after, a prompt for coding agents, and every change on the way.
tags: []
sources: []
created: 2026-12-29T23:52:09Z
updated: 2026-12-30T14:19:51Z
---

# Upgrading from 0.0.15 to v3

This guide takes a project from ForgeFrame 0.0.15 straight to 3.x. It covers every change in between, so you do not need the other upgrade guides or any version on the way. It also fits 0.0.16 and 0.0.17, which have the same API.

Allow time for the whole job: most calls change their form. TypeScript reports most of the old forms. In plain JavaScript, old options of `create()` and `initHost()`, and old lifecycle props, throw a `VALIDATION` error that names the replacement. A removed method, such as `instance.clone()`, throws an ordinary `TypeError`, and a removed property, such as `instance.state`, is `undefined`. The changes that nothing reports are in [Behavior that changes without an error](#behavior-that-changes-without-an-error); read that list whatever tools you use.

The two sides keep their names: the **consumer** calls `create()` and `render()`, and the **host** is the page inside the iframe or popup.

## Check click handlers first

This is the change most likely to break a page after the upgrade compiles. A widget that passes a callback prop straight to a click handler also passes the click event to it:

<!-- readme-check: skip -->
```tsx
// Rejects in v3: the click event becomes the callback's argument
<button onClick={props.onCancel}>Cancel</button>

// Works
<button onClick={() => props.onCancel()}>Cancel</button>
```

An event cannot cross to another window. In 0.0.15 a native DOM event arrived as `{ isTrusted: true }`, so nobody noticed it. A React event already failed: the call rejected with a message about a circular structure, and the callback never ran, so such a button starts to work once you fix it. In v3 the call rejects with `VALIDATION`, the callback does not run, and the message shows the fix:

```text
Cannot send a DOM event at args.0. A click handler such as onClick={props.onCancel} passes its event to the callback; write onClick={() => props.onCancel()} instead.
```

Search the host for every place that hands over a callback without calling it, in all these forms:

- `onClick={props.onCancel}` or `onClick={window.hostProps.onCancel}`, and the same with `onSubmit`, `onChange` and other handlers
- `button.addEventListener('click', hostProps.onCancel)`
- `button.onclick = hostProps.onCancel`
- `@click="onCancel"` in Vue, `on:click={onCancel}` in Svelte, and the same in other frameworks
- a component of your own that receives the callback and passes it on to a handler

If the callback is optional, write `() => props.onCancel?.()`.

A callback that receives an `Error`, such as `props.onPaymentError(error)` or `props.onCloseModal({ error })`, now sends an `Error` with its message, and with the name and the code in `cause`. In 0.0.15 only the fields that your code had added arrived, such as `code`, and often that was `{}`. So on the other side, **read the code of such an error from `error.cause`**, and send any other field as plain data: `props.onPaymentError({ message: error.message, declineReason: error.declineReason })`. Code that sends `{ name: error.name, message: error.message }` still works.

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

The built-in `hostProps.onError(error)` is different. It becomes `host.reportError(error)`, and keeps the `Error`.

A callback that takes no arguments, declared with `args: []`, is affected as well.

Host controls such as `onClick={hostProps.close}` need a change too, because they moved to the `host` handle: `onClick={() => host.close()}`.

## Upgrade with a coding agent

Paste this prompt into your coding agent, in the project that uses ForgeFrame. If the consumer and the host are in separate projects, run it in each one.

```text
Upgrade this project from ForgeFrame 0.0.15 to the latest ForgeFrame 3.x.

Read this guide in full before you edit anything, and follow it. It is
complete: do not use the guides for other versions.
https://raw.githubusercontent.com/jshsmth/forgeframe/main/docs/guide/migrating-v0-to-v3.md
The current API is described in the README, and in these pages when you need
more detail:
https://raw.githubusercontent.com/jshsmth/forgeframe/main/README.md
https://raw.githubusercontent.com/jshsmth/forgeframe/main/docs/guide/host-api.md
https://raw.githubusercontent.com/jshsmth/forgeframe/main/docs/guide/props.md
https://raw.githubusercontent.com/jshsmth/forgeframe/main/docs/guide/react.md
https://raw.githubusercontent.com/jshsmth/forgeframe/main/docs/guide/typescript.md
https://raw.githubusercontent.com/jshsmth/forgeframe/main/docs/guide/advanced.md
If you cannot open the guide, stop and tell me. Do not work from memory.

1. Find the installed ForgeFrame version in the lockfile. If it is not 0.0.15,
   0.0.16 or 0.0.17, stop and tell me: another guide applies.
2. Find every use of ForgeFrame: imports, component definitions, factory calls,
   window.hostProps, getHostProps(), event handlers, React wrappers, tests,
   mocks and type declarations. Run the type checker, the linter and the tests
   now, and keep the results to compare.
3. Tell me which sides this project has: the consumer (calls create() and
   render()), the host (calls initHost() or reads window.hostProps), or both.
4. Search for callbacks that are passed to an event handler without being
   called, such as onClick={hostProps.onCancel},
   addEventListener('click', hostProps.onCancel) or @click="onCancel". Follow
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
   The built-in hostProps.onError(error) becomes host.reportError(error).
5. Install the latest 3.x directly. Do not install a version in between. Keep
   the way the project writes versions, such as an exact version. Then work
   through the guide's upgrade checklist in order.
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
8. Go through "Behavior that changes without an error" line by line, and tell
   me which lines apply to this project.
9. Run the same checks again. If you can run a browser, also check render, a
   prop update, a callback made after that update, close, and a reload of the
   host page.

Rules:
- Take allowed origins from the existing code or configuration. If you cannot
  find them, ask me. Use '*' only where the old code already allowed every
  origin, and list each place you used it.
- Use props: 'unchecked' only where the old host had no prop definitions and
  you cannot import the component, and list each place.
- Do not silence an error about a value that cannot be sent, such as a Map or a
  click event, with prop.any() or a try/catch. Fix the value.
- Keep the project's behavior the same. Do not refactor unrelated code. If you
  find a bug that was there before the upgrade, report it and leave it. One
  exception: where the host saves a callback from inside an object or array,
  also in React state, read it at each call from the object that host.ready
  resolved to, as "Callbacks inside prop.any()" in the guide shows.
- Do not hide problems with any, type assertions, @ts-ignore, or skipped or
  deleted tests.
- Do not deploy or publish. A 3.x side cannot connect to a 0.0.15 side, so
  both sides must be released together.

When you finish, tell me what you changed, what you checked and what you could
not check, and what the other side must change if it is not in this project.
```

Review the result as you would any other change. Check the origin lists first, because they decide which sites can connect.

## Upgrade consumer and host together

A 3.x window does not talk to a 0.0.15 one. Install the same 3.x version in both projects, rebuild both, and deploy them together. If you cannot, serve the v3 host at a new URL and point the v3 consumer at it, while old consumers keep using the old URL. Partners who embed your page on their own schedule need this second way.

A mixed pair never starts:

| Consumer | Host | In the host | In the consumer |
|---|---|---|---|
| 0.0.15 | 3.x | `initHost()` throws `VERSION_MISMATCH` and says to upgrade both sides to ForgeFrame 3 together | `render()` rejects after `timeout` with "did not initialize within 10000ms" |
| 3.x | 0.0.15 | `initHost()` returns `null` and logs "Failed to parse ForgeFrame payload from window.name", so code that reads `window.hostProps` fails | `render()` rejects with `INIT_TIMEOUT`, and the message says to check that both sides run the same major version |

Within 3.x this is easier: every 3.x version can talk to every other 3.x version.

## A complete example

This is one integration in both versions. Your own code probably needs the same steps.

<!-- readme-check: skip -->
```typescript
// 0.0.15: the consumer
import ForgeFrame, { prop } from 'forgeframe';

const PaymentForm = ForgeFrame.create<PaymentProps>({
  tag: 'payment-form',
  url: 'https://pay.example.com/checkout',
  domain: 'https://pay.example.com',
  allowedConsumerDomains: ['https://shop.example.com'],
  timeout: 15000,
  props: {
    amount: prop.number(),
    dueDate: { schema: prop.date(), required: true },
    theme: { schema: prop.string(), default: 'light' },
    items: prop.array().of(prop.object().shape({ id: prop.string() })),
    onSuccess: prop.function<(txn: { id: string }) => void>(),
  },
});

const payment = PaymentForm({
  amount: 99.99,
  dueDate: new Date(),
  items: [{ id: 'a1' }],
  onSuccess: (txn) => console.log('Paid', txn.id),
  onClose: () => console.log('Closed'),
});
await payment.render('#payment');

// 0.0.15: the host
import { initHost, prop, type HostProps } from 'forgeframe';

declare global {
  interface Window { hostProps?: HostProps<PaymentProps> }
}

// paymentProps repeats the props definitions of the component
initHost(paymentProps, ['https://shop.example.com']);
const hostProps = window.hostProps!;
document.getElementById('total')!.textContent = `$${hostProps.amount}`;
document.getElementById('pay')!.onclick = async () => {
  await hostProps.onSuccess({ id: 'TXN_123' });
  await hostProps.close();
};
```

In v3, put the definition in a module that both sides import:

```typescript
// shared-payment-form.ts
import { create, prop } from 'forgeframe';

export const SharedPaymentForm = create({
  tag: 'payment-form',
  url: 'https://pay.example.com/checkout',
  hostOrigins: 'https://pay.example.com',
  initTimeout: 15000,
  props: {
    amount: prop.number(),
    dueDate: prop.date(),
    theme: prop.string().default('light'),
    items: prop.array(prop.object({ id: prop.string() })),
    onSuccess: prop.function({ args: [prop.object({ id: prop.string() })] }),
  },
});
```

```typescript
// v3: the consumer
import { SharedPaymentForm } from './shared-payment-form';

const payment = SharedPaymentForm({
  amount: 99.99,
  dueDate: new Date(),
  items: [{ id: 'a1' }],
  onSuccess: (txn) => console.log('Paid', txn.id),
});
payment.event.on('close', () => console.log('Closed'));
await payment.render('#payment');
```

```typescript
// v3: the host
import { initHost } from 'forgeframe';
import { SharedPaymentForm } from './shared-payment-form';

const host = initHost(SharedPaymentForm, {
  consumerOrigins: ['https://shop.example.com'],
});
if (host) {
  const props = await host.ready;
  document.getElementById('total')!.textContent = `$${props.amount}`;
  document.getElementById('pay')!.onclick = async () => {
    await props.onSuccess({ id: 'TXN_123' });
    await host.close();
  };
}
```

If the two sides are in separate repositories, publish the shared module as a small package, or keep one copy of the definitions in each repository. Without the component, the host passes its own definitions: `initHost({ props: { ... }, consumerOrigins })`.

The examples use top-level `await`, which needs an ES module (`<script type="module">`) and a build target of ES2022 or later. Otherwise, put the code in an `async` function.

## Upgrade checklist

The code may not compile until you finish. Fix the prop definitions before you look at errors about the type `never` in other files: most of those disappear with them.

1. Run the type checker and the tests, and keep the results. Then install the latest 3.x on both sides: `npm install forgeframe@3`. A range such as `^0.0.15` does not move to 3.x by itself.
2. [Fix callbacks that are passed straight to event handlers, and callbacks that are given an `Error`](#check-click-handlers-first).
3. [Change the imports](#imports-and-package).
4. [Start the host with `initHost()`, await its props, and call controls on `host`](#host-start-up-and-props).
5. [List the allowed origins](#origins-and-security).
6. [Rename or remove component options](#component-options).
7. [Rewrite prop definitions](#prop-definitions), including every callback. [Write its schemas for what really arrives](#write-schemas-for-what-really-arrives), or a payment can get lost.
8. [Replace lifecycle props with events](#events), and pass only declared props.
9. [Update the calls on instances](#instances-and-updates) and [error handling](#errors).
10. [Change the React wrapper](#react).
11. [Check what each callback sends and returns](#what-calls-carry), and [replace values that v3 rejects](#values-that-v3-rejects).
12. [Update the types](#types), and the tests. A mock that returns a date as a string keeps passing while the real page gets a `Date`.
13. [Read the list of silent changes](#behavior-that-changes-without-an-error).
14. Test both sides together, with a payment or whatever your widget is for: success, failure, cancel, a prop update, a reload of the host page, and popups if you use them.
15. [Release both sides together](#upgrade-consumer-and-host-together), or serve the v3 host at a new URL.

## Imports and package

The `ForgeFrame` object is gone, both as the default export and as a named one.

| 0.0.15 | v3 | What to do |
|---|---|---|
| `import ForgeFrame from 'forgeframe'`, `import { ForgeFrame } from 'forgeframe'` | `import { create, prop, initHost } from 'forgeframe'` | Import each function by name, or use `import * as ForgeFrame from 'forgeframe'` |
| `createReactComponent` from `'forgeframe'` | From `'forgeframe/react'` | Change the import. See [React](#react) |
| `CONTEXT.POPUP`, `EVENT.RENDERED` | `'popup'`, `'rendered'` | Use the strings |
| `PROP_SERIALIZATION` | Removed | Delete it. See [Prop definitions](#prop-definitions) |
| `PopupOpenError` | `error.code === 'POPUP_BLOCKED'` | See [Errors](#errors) |
| `isStandardSchema(value)` | Removed | Check `'~standard' in value` yourself |
| `StringSchema` and the other schema classes as values | Types only | Build schemas with `prop.*`. `instanceof` checks on them no longer work |
| ES module | ES module, and a [script tag](script-tag.md) for pages without a build step | None |
| Any `moduleResolution` | `bundler`, `node16` or `nodenext` for `forgeframe/react` | Update `tsconfig.json` if it uses `node` or `node10` |
| TypeScript, any recent version | TypeScript 5.0 or later | Upgrade TypeScript if needed |
| Browsers with ES2022 | Chrome 93, Firefox 92, Safari 15.4 or later | Transpile for older browsers |

## Host start-up and props

In 0.0.15 the initial props travelled in `window.name`, so a host could read `window.hostProps` on the line after `initHost()`. In v3 they arrive in a message, after both windows have checked each other's origin. The host therefore awaits `host.ready`, and code that ran at the top of the module has to run after it.

The props object holds only the consumer's props. The controls, such as `close()`, are on the `host` handle that `initHost()` returns.

| 0.0.15 | v3 | What to do |
|---|---|---|
| `initHost(propDefinitions, allowedConsumerDomains)` | `initHost(Component, { consumerOrigins })` | Pass the shared component. Without one: `initHost({ props: propDefinitions, consumerOrigins })`. Use that form too if one page serves several tags, because `initHost(Component, ...)` throws in a window that was opened for another tag |
| `initHost()`, which accepted every field without checks | `initHost({ props: 'unchecked', consumerOrigins })` | Better: pass the component. `'unchecked'` keeps the old behavior |
| `create()` in the host page started the host | `create()` only defines the component | Call `initHost()` |
| `allowedConsumerDomains` on `create()` | `consumerOrigins` on `initHost()`; `create()` throws for the old one | Move the list. If it was in both places, compare the two first |
| `window.hostProps`, `getHostProps()`, `Component.hostProps`, `host.hostProps`, `host.getProps()` | `const props = await host.ready` | Await it once, then read from `props`. Updates change this object in place |
| `hostProps.close()`, `focus()`, `resize()`, `show()`, `hide()`, `export()`, `getPeerInstances()`, `uid`, `tag` | The same names on `host` | Call `host.close()` and so on. Pass `host` to helpers that need controls |
| `hostProps.onError(error)` | `host.reportError(error)` | Rename. The message reaches the consumer, and the error's name and code in `error.cause` |
| `hostProps.getConsumerDomain()` | `host.consumerOrigin` | Read the property |
| `const { cancel } = hostProps.onProps(fn)` | `const stop = host.onProps(fn)` | Call `stop()`. Subscribe before you await `ready`, or right after it. A handler added before `ready` also receives the first props. In React, an effect runs too late for both; see [When to subscribe](props.md#when-to-subscribe) |
| `hostProps.getConsumer()` | Removed | Talk to the consumer through callback props |
| `hostProps.consumer.props` | `await host.ready` | Read the props from there |
| `hostProps.consumer.export(data)` | `host.export(data)` | The consumer reads `instance.exports` after the `exports` event |
| `hostProps.children.CardField({...}).render('#card')` | Removed | Import the child component in the host and render it there. Its page calls `initHost(CardField, { consumerOrigins })` with this host's origin |
| `initHost(defs, origins, { deferInit: true })`, then the first read of `window.hostProps` or `host.flushInit()` | `initHost(Component, { consumerOrigins, autoInit: false })`, then `host.init()` | Call `host.init()` when the page is ready to show. Reading props no longer starts it |
| A second `initHost()` replaced the definitions or the allowlist | Throws while a host is active | Pass everything to one call. To restart, call `host.destroy()` first |
| `host.event.on('props' \| 'error', fn)`, `host.getInitError()` | `host.onProps(fn)`, `host.on('error', fn)` | Use the new methods |
| `isEmbedded()`, `Component.isHost()`, `Component.isEmbedded()` | `isHost()` | Replace the call |
| `declare global { interface Window { hostProps } }` | Not needed | Delete it. The types come from the component |
| 15 reserved prop names, such as `close` and `uid` | `then` and `children` | Rename a prop called `then` |

Four things to keep in mind:

- **`initHost()` returns `null`** when ForgeFrame did not open the page, as before. Old code usually failed on the next line, at `window.hostProps`. If the page has no standalone mode, throw an error that says so.
- **`initHost(Component, ...)` checks with the component's own schemas.** If the old host used looser definitions, or none, props that it used to accept can now be rejected.
- **Do not measure the page right after `ready`.** The iframe has no layout yet. To fit the iframe to its content, pass `autoResize: true` to `initHost()`. See [Sizing the iframe to its content](host-api.md#sizing-the-iframe-to-its-content).
- **Leave `window.name` alone.** The host needs it to reconnect after a reload. In 0.0.15 it was cleared at the start.

## Origins and security

Each side now has to say which origins it trusts.

| 0.0.15 | v3 | What to do |
|---|---|---|
| `initHost(defs)` without a list accepted every site | `consumerOrigins` is required | List the sites that may embed the page. Use `'*'` only if any site may |
| `domain` on `create()`, added to the URL's own origin | `hostOrigins`, which has to include the URL's origin as well | Rename it, and check that the list covers `url` |
| `url: (props) => ...` without `domain` | Throws without `hostOrigins` | List the origins that the function can return, or `'*'` |
| `*` matched any characters, so `https://*example.com` also matched `https://evilexample.com` | `*` stands only for leading labels, as in `https://*.example.com` | Rewrite the pattern, or use a `RegExp` with `^` and `$` |
| `pay.example.com`, `https://Pay.example.com`, `https://pay.example.com:443` or `https://pay.example.com/` were accepted and never matched | Throw, and name the correct origin | Write the origin as the browser reports it: scheme, lowercase host, no default port, no path |
| `attributes: { sandbox: '...' }` | `sandbox: '...'` | Move it. It has to include `allow-scripts` and `allow-same-origin`. The default is the same as before |
| `attributes: { sandbox: false }`, which left the iframe without a sandbox | `sandbox: false`, with the same effect | Move it, if you still want no sandbox |
| `getPeerInstances()` worked for every component | Only for components with `peers: 'same-origin'` or `peers: <origins>` | Add `peers` to the components whose hosts call it and to those they should find |
| `getPeerInstances({ anyConsumer: true })` | `getPeerInstances({ allTags: true })` | Rename the option |

[Origin security](advanced.md#origin-security) explains the patterns and the sandbox.

## Component options

`create()` now throws for an option that it does not know, and suggests the closest name.

| 0.0.15 | v3 | What to do |
|---|---|---|
| `defaultContext` | `context` | Rename |
| `timeout` | `initTimeout`, a finite number of milliseconds | Rename. It limits only the start of the host |
| `domain` | `hostOrigins` | Rename. See [Origins and security](#origins-and-security) |
| `allowedConsumerDomains` | `consumerOrigins` on `initHost()` | Move it |
| `autoResize`, which did nothing | Throws on `create()`, and the message points to `initHost()`. The option of the same name there works, and keeps the iframe as tall as its content | Delete it from `create()`. Add `autoResize: true` to `initHost()` only if you want that |
| `eligible: ({ props }) => ({ eligible, reason })` | Throw from `validate: ({ props }) => { ... }` | Move the check. Do it before `render()` too if you used `isEligible()` |
| `children` | Removed | See the `children` row in [Host start-up and props](#host-start-up-and-props) |
| `validate` could be `async`, and its result was then ignored | Has to be synchronous | Do asynchronous checks before `render()` |
| `url` with any scheme | Only `http:` and `https:` | Use an http(s) URL |
| `name`, `src` or `srcdoc` in `attributes` | Throw | Remove them |
| `NaN`, `null` or an unknown field in `dimensions` or `resize()` did nothing or cleared the size | Rejects with `VALIDATION` and names the field | Pass `width` and `height` as CSS strings or finite numbers |
| `cspNonce` passed as a prop | `create({ ..., cspNonce })` | Move it. It is no longer sent to the host |

`tag`, `dimensions`, `style`, `attributes`, `containerTemplate` and `prerenderTemplate` work as before. In a template, `ctx.focus()` no longer returns a promise.

## Prop definitions

The schema alone decides whether a prop is required and what its default is. The object form only adds how the prop travels.

| 0.0.15 | v3 | What to do |
|---|---|---|
| `prop.function<(user: User) => void>()` | `prop.function({ args: [userSchema] })` | Write one schema per argument; `args: []` means none |
| `prop.function<(id: string) => boolean>()` | `prop.function({ args: [prop.string()], returns: prop.boolean() })` | Add `returns` when the result is used. Without it the result is dropped |
| A callback that is sometimes called without an argument | `prop.function({ args: [userSchema.optional()] })` | Add `.optional()` to each argument that a call can leave out. Without it that call rejects, and the callback does not run |
| `prop.function<T>()`, without checks | `prop.function.unchecked<T>()` | Use it when you do not want checks |
| `{ schema: prop.string(), required: true }` | `prop.string()` | Drop `required` |
| `{ schema: prop.string(), queryParam: true }`, which was optional | `{ schema: prop.string().optional(), queryParam: true }` | Add `.optional()`, or the prop becomes required |
| A definition without a `schema`, such as `{ required: true }` | A schema is required | Add one, or `prop.any()` |
| `{ schema: prop.string(), default: 'light' }` | `prop.string().default('light')` | Move the default |
| `{ schema: prop.function(), default: () => onCancel }` | `prop.function({ args: [] }).default(() => onCancel)` | Move the default. It is still a function that returns the callback |
| `value: (ctx) => ...`, `default: (ctx) => ...` | Removed | Compute the value before you call the factory |
| `decorate: ({ value }) => value.trim()` | `prop.string().trim()` | Use a schema method, or change the value before you pass it |
| `hostDecorate` | Removed | Change the value in the host |
| `validate: ({ value }) => ...` on a prop | A schema refinement, or the component's `validate({ props })` | Move the check |
| `alias: 'userEmail'` | Removed | Pass the prop under its own name |
| `sameDomain: true` | `deliverTo: 'same-origin'` | Rename |
| `trustedDomains: [...]` | `deliverTo: [...]` | Rename |
| `serialization: 'base64'` or `'dotify'` | Removed; props are always JSON | Remove it. The host receives the same value |
| `queryParam: ({ value }) => encode(value)`, and the same for `bodyParam` | `true` or a parameter name | Pass the encoded string as its own prop |
| `prop.object().shape({ ... })` | `prop.object({ ... })` | Pass the shape directly |
| `prop.object()`, `prop.object<T>()` | `prop.object({ ... })`, `prop.record(valueSchema)` or `prop.any<T>()` | Choose one. `prop.any<T>()` is not checked |
| `prop.array().of(prop.string())` | `prop.array(prop.string())` | Pass the item schema directly |
| `prop.array()`, `prop.array<T>()` | `prop.array(itemSchema)` or `prop.any<T[]>()` | Choose one |
| `prop.object()` accepted a `Date`, a `Map` or an instance with `toJSON()` | `prop.object({ ... })` rejects them | Use `prop.date()`, or pass plain data |
| `prop.any()` | The same | Declare the callbacks that it holds; see [below](#callbacks-inside-propany). It accepts every value except `undefined`, so an optional one is still `prop.any().optional()` |
| `prop.number()` accepted `Infinity` | Rejects it | Send `null` with `.nullable()` |
| A schema that changes the type, such as `z.string().transform(Number)` | Rejected: a schema has to accept its own output | Pass the final type, or accept both with `z.coerce.number()` |
| Misspelled fields in the object form were ignored | Throw | Fix the name |

### Write schemas for what really arrives

When a call does not fit its schemas, it rejects. For wrong arguments, **the callback does not run**: if that callback is `onSuccess`, the customer has paid and the shop never hears of it. Do not copy the schemas from your TypeScript types without looking at the real calls, because nothing compared those types with the values.

**For a callback that reports a payment or another finished action, use `prop.any<T>()` for its argument**, unless the host has checked the values before it calls. It keeps the type and accepts every value except `undefined`, so the report still arrives, as it did in 0.0.15. The callbacks inside `prop.any()` below show it.

Where you do write a full schema, these are the usual traps:

- **A field from a server can be missing, `null` or another type.** In `onSuccess({ id, createdAt: body.paidAt })`, `body` comes from `response.json()`, so TypeScript never checked it. `.optional()` allows only a missing field. Use `prop.any<string>().optional()` for a field like this, or check the answer before you call.
- **A `Date` can be typed as `string`.** Dates arrived as text in 0.0.15, so the type often says `string` where the other side sends a `Date`. Accept both with `prop.union(prop.date(), prop.string())`.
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

In 0.0.15 the host received `{}` and went on. In v3 the callback runs, and then the host's call rejects because a `Response` cannot be sent. A host that awaits `onSuccess` before it closes the form then stops there, after a successful payment. If other people write these callbacks, you cannot find them by searching your own code.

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

[Checked callbacks](props.md#checked-callbacks) has the full rules.

## Events

ForgeFrame no longer calls props such as `onRendered`. Subscribe to events instead.

```typescript
const Checkout = create({
  tag: 'checkout',
  url: 'https://pay.example.com/checkout',
  props: { amount: prop.number() },
});

const instance = Checkout({ amount: 10 });
instance.event.on('rendered', () => console.log('Ready'));
instance.event.on('close', () => console.log('Closed'));
instance.event.on('error', (error) => console.error(error));
```

A prop that the component does not declare now rejects with `VALIDATION`. In 0.0.15 it was silently dropped. For an old lifecycle prop the message names the event to use.

**Do not declare a lifecycle prop only to make that error go away.** ForgeFrame would accept it and never call it. The same is true for one that your 0.0.15 component already declared, and nothing reports that. Declare `onClose` or `onError` only when the host calls it.

| 0.0.15 | v3 | What to do |
|---|---|---|
| `onRendered`, `onDisplay` passed to the factory | `event.on('rendered', fn)` | Subscribe |
| `onRender`, `onPrerender`, `onPrerendered` | `event.on('render' \| 'prerender' \| 'prerendered', fn)` | Subscribe |
| `onClose` | `event.on('close', fn)` | Subscribe. If the host calls `onClose` itself, declare it as a prop; ForgeFrame then no longer calls it a second time |
| `onDestroy` | `event.on('closed', fn)` | Subscribe |
| `onError`, `onProps`, `onResize`, `onFocus` | `event.on('error' \| 'props' \| 'resize' \| 'focus', fn)` | Subscribe |
| `timeout`, `dimensions` or `cspNonce` passed to the factory | Component options only | Set `initTimeout`, `dimensions` or `cspNonce` on `create()` |
| Any other prop that is not declared | Rejects: `Prop "x" is not declared by the component` | Declare it, fix its name, or remove it. An `undefined` value is ignored |
| `EVENT.PRERENDER`, `PRERENDERED`, `DISPLAY`, `DESTROY` | `'prerender'`, `'prerendered'`, `'rendered'`, `'closed'` | Use the new names. `render` now comes before both loading events. An unknown name throws |
| `event.off(name, fn)`, `event.removeAllListeners()` | The function that `on()` returns | Keep it and call it |
| `event.emit('close')` | Removed | Call `instance.close()` |
| No sign that the Back button restored the page | `event.on('restored', fn)`, `host.on('restored', fn)` | Optional. Refresh what may be out of date; see [the back/forward cache](advanced.md#the-backforward-cache) |

## Instances and updates

| 0.0.15 | v3 | What to do |
|---|---|---|
| `await instance.show()`, `hide()`, `focus()`, `resize()` returned promises | They finish before they return | `await` still works; replace `.then()` and `.catch()`. `resize()` of a popup from another origin throws, so resize it from the host |
| `instance.renderTo(window, '#box')` | `instance.render('#box')` | Replace |
| `instance.clone()` | Call the factory again | Pass the props again |
| `instance.isEligible()` | Removed | Check the condition yourself |
| `instance.state` | Removed, so it reads as `undefined` | Keep a flag of your own. For `state === 'destroyed'`, set it on both `close` and `closed`: a render that fails may emit only `closed` |
| `Component.canRenderTo(win)` | Removed | Delete it |
| `destroy(instance)` | `instance.close()` | Replace |
| `destroyByTag('payment-form')` | `await Promise.all(PaymentForm.instances.map((i) => i.close()))` | Replace |
| `destroyAll()` | `closeAll()` | Rename |
| `Component.instances`, a live array | A frozen copy on each read | Do not change it; read it again when you need it |
| Reading `instance.exports` after `render()` | The `exports` event says when it is there | `instance.event.once('exports', fn)` |
| Exported functions did not reach the consumer | They work, and return promises | `await instance.exports.validate()`. Declare an [`exports` schema](host-api.md#exporting-data-to-consumer) to type and check them |
| `updateProps()` on a closed instance did nothing | Rejects with `CLOSED` | Stop updating it, or ignore that code |
| `updateProps()` during `render()` | Waits for the render, then runs | Do not await it inside a callback that the host calls while it starts |

`updateProps({ theme: undefined })` resets a prop to its schema default. To leave a prop as it is, leave its key out.

## Errors

Every error that ForgeFrame raises is a `ForgeFrameError` with a `code`. Do not match on messages, which have changed.

| 0.0.15 | v3 |
|---|---|
| `error instanceof PopupOpenError` | `error.code === 'POPUP_BLOCKED'` |
| `error.message.includes('did not initialize')` or `'timed out'` | `'INIT_TIMEOUT'` while the host starts, `'CLOSED'` later |
| `'is not allowed for component'` | `'ORIGIN_REJECTED'` |
| `'is required but was not provided'`, `'Validation failed'`, `'Component not eligible'` | `'VALIDATION'`. For an error that your own `validate` threw, read `error.cause` |
| `'was destroyed before initialization completed'` | `'CANCELLED'` after your own `close()`, `'CLOSED'` when the host or the user closed it |
| The host's `error` event gave `{ type: 'init_failed', message, error }` | A `ForgeFrameError`, with the original failure in `cause` |
| An error thrown by a callback or an exported method lost its class and code | Still a plain `Error`; read `error.cause.name` and `error.cause.code` |

`render()` now rejects for more mistakes, such as an undeclared prop, and those reach only its promise, not the `error` event. Add a `catch` to every `render()` that has none.

`render()` can also reject after the host did its work. If the host calls a callback such as `onSuccess` and closes itself while it still starts, for example because the order is already paid, `render()` resolved in 0.0.15 and rejects with `CLOSED` in v3. The callback has run, so do not show `CLOSED` as "could not load".

[Errors](../../README.md#errors) lists every code.

## React

```tsx
import { createReactComponent } from 'forgeframe/react';

const Login = createReactComponent(LoginForm);
```

| 0.0.15 | v3 | What to do |
|---|---|---|
| `createReactComponent(LoginForm, { React })` | `createReactComponent(LoginForm)` | Drop `{ React }`; it throws. For Preact, alias `react` to `preact/compat` in the bundler |
| `withReactComponent(React)(LoginForm)` | `createReactComponent(LoginForm)` | Replace |
| No access to the instance | The `instanceRef` prop | Use it for `exports`, `resize()`, `close()` and events |
| Any extra prop, such as `data-testid`, was ignored | Fails the render as an undeclared prop | Put it on an element around the wrapper |
| A component prop named `onClose`, `context`, `style` or like another wrapper prop was not forwarded | `createReactComponent` throws | Rename the component's prop, for example `onHostClose` |
| Removing a prop from the JSX kept its last value in the host | Resets it to the schema default | Keep passing the prop if the host still needs it |
| A failed render always showed `Error: ...` in red | The same, unless you pass [`renderError`](react.md#failures-and-recovery) | Pass it to show a message that your users can read |
| `ReactDriverOptions`, `ReactComponentType` | `ReactComponentOf<typeof LoginForm>`, `ReactInstance<Exports>` | Import them from `forgeframe/react` |
| DevTools name `ForgeFrame(Component)` | `ForgeFrame(login-form)`, from the tag | Update snapshots that contain it |

`onRendered`, `onError`, `onClose`, `context`, `className`, `style` and `ref` work as before.

## What calls carry

In 0.0.15, props could hold a `Date` or a function, but the arguments and results of a callback could not. In v3 both follow the same rules.

| Value in a call | 0.0.15 | v3 | What to do |
|---|---|---|---|
| `Date` | An ISO string | A `Date` | Remove conversions such as `new Date(value)`, which still work on a `Date`. Declare it with `prop.date()`. Code that calls string methods on it breaks |
| Function | `null`, or a missing field | A function that returns a promise | Nothing breaks. You can now pass a progress callback or return an unsubscribe function |
| `undefined` before another argument | `null` | `undefined` | Check for `undefined`; a default parameter value now applies |
| Trailing `undefined` arguments | `null` | Left out | Do not rely on `arguments.length` |
| `undefined` as an array entry, in props too | `null` | Rejects | Send `null` and accept it with `.nullable()` |
| `Error`, `DOMException`, in props too | `{}`, or only the fields you had added, such as `code` | An `Error`; its name and code are in `cause`, and other fields stay behind | Read the code from `error.cause`, [as shown above](#check-click-handlers-first), and send other fields as plain data. See [Errors and regular expressions](props.md#errors-and-regular-expressions) |
| `RegExp`, in props too | `{}` | A `RegExp` | Nothing |
| `Promise` inside a value or as an argument, in props too | `{}` | A promise | Handle its rejection. See [Promises](props.md#promises) |
| An error with a `toJSON()` method, such as one from Axios | That method's result | An `Error` with its message, name and code only | If the other side reads more, pass `error.toJSON()`, and first check what it gives away |
| A `URL` as a prop | `{}` | Its address, as a string | Read a string |
| `BigInt` or a cycle | An error, or a call that never settled | Rejects with `VALIDATION` | Send a string, or plain data |

## Values that v3 rejects

In 0.0.15 these values crossed and arrived damaged, mostly as `{}` or `null`. In v3 they reject with `VALIDATION` and the path of the value, such as `Cannot send a value at args.0.tags: Set does not survive JSON. Send plain data, a Date or a function instead.`

The rule covers props, exports, arguments and results, at any depth, under `prop.any()` too. A prop with `sendToHost: false` may still hold any of them.

It also covers fields that nobody reads. If your code copies an options object from other people into a prop, one entry such as `root: document.body` or `discount: NaN` now stops the form from opening. Copy only the fields that you use.

| Value | What arrived in 0.0.15 | Send instead |
|---|---|---|
| A native DOM event | `{ isTrusted: true }` | Nothing, or the fields you need. See [Check click handlers first](#check-click-handlers-first) |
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

An instance with public and private fields still sends only the public ones. ForgeFrame cannot see the private ones, so no error says that they are missing. Add a `toJSON()` if the other side needs them.

The 0.0.15 documentation typed a callback as `(data: FormData) => void`. If you copied that, the host sent an empty object. Send `Object.fromEntries(formData)` instead.

## Types

`create()` takes no type arguments any more. The props, the input and the exports are inferred from the schemas.

| 0.0.15 | v3 | What to do |
|---|---|---|
| `create<LoginProps, LoginExports>({ ... })` | `create({ ..., exports })` | Drop the type arguments. Pass `exports` as `prop.object({ ... })`. Read the types back with `PropsOf<typeof LoginForm>` for what the host receives, `InputOf<typeof LoginForm>` for what you pass to the component, and `ExportsOf<typeof LoginForm>` |
| An interface that you wrote by hand | `props: { ... } satisfies PropsDefinition<LoginProps>` | Keep it only if you want it checked against the schemas |
| `HostProps<P>`, `HostPropsBuiltins` | `HostPropsOf<typeof LoginForm>` for the props, `HostOf<typeof LoginForm>` for the handle | Replace |
| `ForgeFrameComponent<P, X>` | `typeof LoginForm`, or `Component<Props, Input, Exports>` | Replace |
| `ForgeFrameComponentInstance<P, X>` | `ComponentInstance<Props, Input, Exports>` | Replace |
| `DomainMatcher` | `OriginMatcher` | Rename |
| `SiblingInfo` | `PeerInfo` | Rename |
| `InferSchemaOutput<S>` | `StandardSchemaV1.InferOutput<S>` | Rename |
| `EventEmitterInterface` | `EventSubscriber<ComponentEvents<Props, Exports>>` | Replace |
| A callback in the host was typed as you declared it, although it returned a promise | Typed as returning a promise | `await` each call |
| `AutoResizeOptions` | The same name now describes the `autoResize` option of `initHost()` | Delete the import, unless you use that option |
| `EligibilityResult`, `PropContext`, `SchemaPropDefinition`, `SerializationType`, `Prop` | Removed | Delete the imports |

[TypeScript](typescript.md) lists the types that exist now.

## Behavior that changes without an error

Neither TypeScript nor an error message reports these, so check them by hand. If other companies write the callbacks, as the users of your SDK do, tell them about the rows on dates, results and events, and about [the values that v3 rejects](#values-that-v3-rejects).

| Area | 0.0.15 | v3 | What to do |
|---|---|---|---|
| Declared lifecycle props, such as `onClose` or `onRendered` in `props` | ForgeFrame called them | Only the host can call them | Subscribe with `instance.event.on()`, and delete the ones the host does not call. See [Events](#events) |
| Props that only the consumer defines | Reached the host, callbacks included | The host drops every field that its own definitions do not list | Share one definition between both sides, or add the missing props to the host |
| A `Date` in the arguments or the result of a callback | An ISO string | A `Date`. Text such as `'Paid on ' + date` changes, and string methods throw | Format the date yourself. If other companies wrote the callback, keep sending text with `date.toJSON()`: it gives what 0.0.15 sent, also `null` for an invalid date, where `toISOString()` throws |
| The result of a callback declared with `prop.function({ args })` | Reached the host | Dropped, so the host gets `undefined` | Add `returns` where the host uses it |
| A callback inside `prop.any()` that returns a value by accident | The host got `{}` | The callback runs, then the host's call rejects | [Declare the callback](#callbacks-inside-propany) |
| `undefined` before another argument | `null` | `undefined` | Check for `undefined` |
| A `URL` as a prop | `{}` | Its address, as a string | Read a string |
| React: a prop that you remove from the JSX | Kept its last value in the host | Goes back to its default | Keep passing it if the host needs it |
| Slow callbacks | A call rejected when the callback took more than 10 seconds | A call waits as long as the other window is open | Add your own time limit if you relied on that one. See [How long remote calls wait](props.md#how-long-remote-calls-wait) |
| Callbacks after an update | A callback that the host saved at the start failed with "Function with id ... not found" after any `updateProps()` | A saved top-level callback calls the consumer's latest function. A saved callback from inside an object or array still rejects once an update replaces it | **[Read nested callbacks at each call](#callbacks-inside-propany).** Remove other workarounds |
| More than 500 callbacks | The oldest ones silently stopped working | `render()` or `updateProps()` rejects with `CAPACITY` | Pass fewer callbacks, such as one per list with the item's ID |
| Large props | The first props had to fit in 32 KB | No such limit | Remove workarounds |
| Reloading the host page | The host lost its props, because `window.name` was cleared | The host reconnects and gets the latest props | Remove workarounds |
| Popup when the user leaves or reloads the consumer page | Stayed open | Closes | Do not rely on it staying open |
| Removing the iframe from the page | The instance stayed open | It closes after one to two seconds, and emits `close` | To keep an iframe for later, call `hide()` |
| Blocked popup | The instance was destroyed | It stays open, so `render('#box', 'iframe')` on the same instance works | If you do not try again, call `close()`. It emits `close`, for a form that never opened: if your `close` handler tells the shop that the customer cancelled, remove that handler first, with the function that `on()` returned |
| The form closes while it loads | Also called `onError` | Only `render()` rejects: with `CANCELLED` after your own `close()`, or `CLOSED` when the visitor closed the popup. There is no `error` event | Handle both in the `catch` of `render()` |
| A second `render()` while the first is still running | Opened a second frame, and at least one of them failed | Joins the first one if the arguments are the same, and rejects otherwise. After rendering, it rejects as before | None |
| `queryParam` and `bodyParam` | Sent whatever `sendToHost`, `sameDomain` or `trustedDomains` said | `sendToHost` and `deliverTo` decide that too | Check that your server still gets each parameter |
| A `Date` in `queryParam` or `bodyParam` | Sent as JSON, with quotes: `"2026-01-02T03:04:05.678Z"` in quotation marks | Sent without the quotes | Change a server that parses it as JSON |
| `null` in `queryParam` or `bodyParam` | Sent as the text `null` | The parameter is left out | Treat a missing parameter as `null` |
| Several schema rules | A second `.pattern()`, `.email()` or `.url()` replaced the first | All of them apply | Remove rules that you do not want |
| Remote errors | The other window's stack trace came along | The message does, and the error's name and code in `error.cause` | Log errors in the window where they happen. Put nothing private in a message, name or code |
| The `prerenderTemplate` element of a popup | Stayed in your page beside the popup | Removed once the popup has loaded | Build what should stay in `containerTemplate` |
| Popup size | `resize()` set the outer window | It sets the content area | Remove an allowance for the title bar |
| A popup with `width: '100%'` or another unit than `px` | Used the number, so it opened 100 pixels wide | Opens 500 pixels wide, or high | Give popups a size in pixels |
| The order of the fields in a checked argument or result | As sent | The fields of the schema come first, in its order | Do not sign, hash or compare `JSON.stringify(value)` |

Then finish the last two steps of the [checklist](#upgrade-checklist): test both sides together, and release them together.
