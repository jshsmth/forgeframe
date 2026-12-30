---
name: guide/migrating-from-zoid
title: Migrating from zoid
desc: How zoid 10 and 11 options, props, events, and xprops map to ForgeFrame, and what has no equivalent.
tags: []
sources: []
created: 2026-12-28T09:26:46Z
updated: 2026-12-30T09:33:15Z
---

# Migrating from zoid

This guide maps zoid 10 and 11 to ForgeFrame 3. zoid's *parent* is the ForgeFrame **consumer**, and its *child* is the **host**.

## Before you start

ForgeFrame and zoid cannot talk to each other, so both sides must move together. If other companies embed your component, serve the ForgeFrame host at a new URL. Existing embedders keep using the zoid page until they upgrade.

Check these differences first, because they can block or silently change an integration:

- **`window` prop:** pass the popup to `render(container, 'popup', { window })` instead, from 2.5.0. It must still be blank. See [Opening the popup before asynchronous work](advanced.md#opening-the-popup-before-asynchronous-work).
- **No equivalent:** `renderTo()`. See the [feature comparison](comparison.md#feature-comparison).
- **Sandbox:** zoid sets no iframe sandbox. ForgeFrame applies one by default, which blocks top-level navigation, modal dialogs and downloads, among other things. Test redirects and bank verification pages, and set the [`sandbox` option](advanced.md#sandbox) if they need more.
- **Undeclared props:** zoid sends every prop you pass. ForgeFrame rejects a prop that the component does not declare: `render()` and `updateProps()` reject with `VALIDATION` and name it.
- **Callback values:** arguments and results follow the same rules as props, so a `Date` arrives as a `Date` and a function as a remote function. A value that JSON would change, such as a `Map` or a click event, rejects the call. See [Cross-window callback values](props.md#cross-window-callback-values).

## Convert the component definition

A zoid definition:

```javascript
const SignInForm = zoid.create({
  tag: 'sign-in-form',
  url: 'https://auth.example.com/login',
  dimensions: { width: '400px', height: '350px' },
  allowedParentDomains: ['https://app.example.com'],
  props: {
    email: { type: 'string', required: false },
    onLogin: { type: 'function', required: true },
  },
});
```

The same component in ForgeFrame. The allowlist moves to the host page:

```typescript
// sign-in-form.ts, imported by the consumer and the host
import { create, prop } from 'forgeframe';

export const SignInForm = create({
  tag: 'sign-in-form',
  url: 'https://auth.example.com/login',
  dimensions: { width: 400, height: 350 },
  props: {
    email: prop.string().optional(),
    onLogin: prop.function({ args: [prop.string()] }),
  },
});
```

| zoid option | ForgeFrame |
|---|---|
| `url: ({ props }) => ...` | `url: (props) => ...`, which also requires `hostOrigins` |
| `domain` | `hostOrigins` |
| `allowedParentDomains` | `consumerOrigins` in `initHost()`; required |
| `defaultContext` | `context` |
| `autoResize` | [`autoResize: true`](host-api.md#sizing-the-iframe-to-its-content) in `initHost()` for the height, or `autoResize: { height, width, element }`. Both are off in the object until you set them |
| `attributes: { iframe: { ... } }` | `attributes: { ... }` |
| `attributes: { popup: { left, top, ... } }` | [`popupFeatures: { left, top }`](advanced.md#popup-position). The size comes from `dimensions`. Leave out the others, such as `resizable` or `toolbar`: browsers ignore them, and ForgeFrame refuses them |
| `containerTemplate` | `containerTemplate`. The context has no `event` or `state`, and `prerenderFrame` is an element rather than an iframe |
| `prerenderTemplate` | `prerenderTemplate`. It renders on the consumer page. For a popup, use [`popupPrerenderTemplate`](templates.md#popup-loading-content). Return an element such as a `div`, not an `html` document |
| `eligible` | Throw from `validate`, and check the same condition before you render |
| `exports` | `exports`, a schema. Read the methods from `instance.exports` |
| `children` | Import the child component in the host page and [render it there](advanced.md#nested-components) |
| `method` | None; a component with a `bodyParam` prop loads with `POST` |
| `enableBfcache` | None; ForgeFrame never stops a browser from keeping the page. See [the back/forward cache](advanced.md#the-backforward-cache) |
| `bridgeUrl`, `getExtensions` | None |

## Convert the prop definitions

Props are required unless their schema accepts `undefined`.

| zoid prop option | ForgeFrame |
|---|---|
| `type` | A schema, such as `prop.string()` |
| `required: false` | `.optional()` |
| `default` | `.default(value)` |
| `validate` | A schema rule, such as `.min(1)`, or the component's `validate` for rules across props |
| `queryParam`, `bodyParam` | The same names, in the [object form](props.md#advanced-prop-definitions) |
| `queryValue`, `bodyValue` | Pass the encoded value as its own prop |
| `sendToChild: false` | `sendToHost: false` |
| `sameDomain: true` | `deliverTo: 'same-origin'` |
| `trustedDomains` | `deliverTo` with a list of origins |
| `value`, `decorate` | Compute the value before you call the component |
| `childDecorate` | Compute the value in the host |
| `serialization` | None; props cross as JSON |
| `alias`, `allowDelegate` | None |

## Convert the parent page

`render()` works the same way. Lifecycle callbacks move from props to events:

```typescript
import { SignInForm } from './sign-in-form';

const signIn = SignInForm({
  email: 'user@example.com',
  onLogin: (email) => console.log('Signed in:', email),
});

signIn.event.on('closed', () => console.log('Sign-in form closed'));
await signIn.render('#container');
```

| zoid prop or method | ForgeFrame |
|---|---|
| `onRender`, `onPrerender`, `onPrerendered`, `onRendered`, `onClose`, `onResize`, `onFocus`, `onError`, `onProps` | `instance.event.on()` with `'render'`, `'prerender'`, `'prerendered'`, `'rendered'`, `'close'`, `'resize'`, `'focus'`, `'error'`, `'props'` |
| `onDestroy` | `instance.event.on('closed', ...)` |
| `onDisplay` | `instance.event.on('prerendered', ...)`: the container and the loading content are in place together. Unlike in zoid, both loading events also fire when no loading content is shown |
| `timeout` | `initTimeout` in `create()` |
| `cspNonce` | `cspNonce` in `create()` |
| `instance.clone()` | Call the component again with the same props |
| `zoid.destroy()`, `zoid.destroyComponents()` | `closeAll()` |

`render()` resolves after the loading content fades out, about 100 ms after the host is ready with the default styles. Do not use it to time how fast the host loads.

## Convert the child page

zoid fills `window.xprops` when `create()` runs. ForgeFrame starts only when you call `initHost()`, and the props arrive with `await host.ready`:

```typescript
import { initHost } from 'forgeframe';
import { SignInForm } from './sign-in-form';

const host = initHost(SignInForm, {
  consumerOrigins: ['https://app.example.com'],
});

if (host) {
  const props = await host.ready;
  document.querySelector('form')!.onsubmit = async (event) => {
    event.preventDefault();
    await props.onLogin('user@example.com');
    await host.close();
  };
}
```

| zoid `window.xprops` | ForgeFrame |
|---|---|
| Your own props | `const props = await host.ready` |
| `close`, `focus`, `resize`, `show`, `hide`, `export`, `onProps` | The same names on `host` |
| `onProps(handler).cancel()` | Call the function that `host.onProps(handler)` returns |
| `onError` | `host.reportError()`. The consumer gets the message, and the name and code in [`cause`](../../README.md#errors) |
| An error as an argument, a prop or a result | The same, but it arrives as a plain [`Error`](props.md#errors-and-regular-expressions) without the stack and other fields that zoid sent |
| A promise as an argument, a prop or a result | The same. Handle its rejection: see [Promises](props.md#promises) |
| `uid`, `tag` | `host.uid`, `host.tag` |
| `getParentDomain()` | `host.consumerOrigin` |
| `getSiblings()` | `host.getPeerInstances()`, after you set the component's [`peers` option](host-api.md#peer-discovery). It gives the exports, not the props. Its methods return promises, and [can take and return functions](host-api.md#calls-between-widgets) |
| `getParent()` | [`host.getConsumerWindow()`](host-api.md#the-consumers-window). Pass `host.consumerOrigin` to its `postMessage()` |
| `parent.props`, `parent.export()` of a nested component | The page in the middle passes them on: see [Nested components](advanced.md#nested-components) |
| `parent.props`, `parent.export` | None; pass what the child needs as its own props |

## Test the migration

Before you switch embedders over, check these paths with the consumer and the host on different origins:

1. Render, update props, and call a callback in each direction.
2. Embed the host from an unlisted origin. `initHost()` throws `ORIGIN_REJECTED`.
3. Follow every redirect and external page inside the iframe, to confirm that the sandbox allows it.
4. Remove the component from the page and navigate away with a popup open, to confirm that your own cleanup runs.
