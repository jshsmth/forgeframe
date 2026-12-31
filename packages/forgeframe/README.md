# ForgeFrame

[![npm version](https://img.shields.io/npm/v/forgeframe.svg)](https://www.npmjs.com/package/forgeframe)
[![Test](https://github.com/jshsmth/forgeframe/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/jshsmth/forgeframe/actions/workflows/test.yml)
[![GitHub Release](https://img.shields.io/github/v/release/jshsmth/forgeframe)](https://github.com/jshsmth/forgeframe/releases)

**Embed payment, sign-in and partner widgets from another origin, with verified origins and validated, typed props.**

ForgeFrame is a TypeScript library for teams whose pages are embedded in other sites. It renders your page in an iframe or popup, passes it data and callbacks, and handles the messaging between the two origins. It has no runtime dependencies, and ships as ES modules and as a script tag for pages without a build step.

## Why ForgeFrame

- **The host page chooses who embeds it.** `initHost()` does not start without a list of allowed origins, and it verifies the embedding page's origin before it reads any props.
- **One contract for both sides.** Define the props once with schemas. TypeScript infers the types, and the consumer and the host each check the values against those schemas at runtime, including the [arguments and results of callbacks](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/props.md#checked-callbacks). Zod, Valibot and other [Standard Schema](https://standardschema.dev/) libraries work too.
- **Callbacks work across origins.** The host calls `props.onSuccess(...)` and awaits the answer. A call can carry plain data, `Date`s and further functions. No `postMessage` code is needed.
- **Failures have codes.** Handle a blocked popup, a timeout or a version mismatch by its `error.code`.
- **It recovers from reloads.** When the host page reloads, ForgeFrame reconnects and sends it the latest props.

ForgeFrame solves the same problem as [zoid](https://github.com/bluepnume/zoid). The [comparison](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/comparison.md) covers the differences, including what zoid does that ForgeFrame does not, and [Migrating from zoid](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/migrating-from-zoid.md) maps each API.

## Used By

<a href="https://www.tyrohealth.com/">
  <img src="https://raw.githubusercontent.com/jshsmth/forgeframe/main/docs/assets/tyro-health-used-by.png" alt="Tyro Health" width="220">
</a>

Tyro Health uses ForgeFrame in production, powering millions of invoices.

## Terminology

Every integration has two sides:

- **Consumer**: the outer app. It renders the iframe or popup and passes props into it.
- **Host**: the inner app running in the iframe or popup. It starts with `initHost()` and reads those props from `await host.ready`.

For example, a payment provider lets merchants embed its checkout form:

| | Consumer | Host |
|--|----------|------|
| **Built by** | The merchant | The payment provider |
| **Origin** | `https://shop.example.com` | `https://pay.example.com` |
| **Role** | Embeds the checkout and handles `onSuccess` | Renders the checkout UI and calls `onSuccess` after payment |

```
┌─────────────────────────────────────────────────────────────────┐
│  Consumer (merchant site, shop.example.com)                     │
│                                                                 │
│  Checkout({ amount: 99, onSuccess: (payment) => {               │
│    // Fulfill the order                                         │
│  }}).render('#checkout-container');                             │
│                         │                                       │
│                         ▼                                       │
│      ┌──────────────────────────────────────────────┐           │
│      │  Host (payment form, pay.example.com)        │           │
│      │                                              │           │
│      │  const props = await host.ready;             │           │
│      │                                              │           │
│      │  // The user enters card details and pays    │           │
│      │  props.onSuccess({ transactionId: 'xyz' });  │           │
│      │  host.close();                               │           │
│      └──────────────────────────────────────────────┘           │
└─────────────────────────────────────────────────────────────────┘
```

| If you want to... | You build the... |
|-------------------|------------------|
| Embed another team's or company's component in your app | **Consumer** |
| Build a component or widget for others to embed | **Host** |
| Build both sides, such as your own micro-frontends | **Both** |

---

## Installation

```bash
npm install forgeframe
```

No build step? From 2.4.0 you can [load ForgeFrame with a script tag](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/script-tag.md).

---

## Quick Start

> **`Consumer`**

Define the component once, in a module that the consumer and the host both import.

```typescript
// payment-form.ts
import { create, prop } from 'forgeframe';

export const PaymentForm = create({
  tag: 'payment-form',
  url: 'https://pay.example.com/checkout',
  dimensions: { width: 400, height: 300 },
  props: {
    amount: prop.number(),
    onSuccess: prop.function({
      args: [prop.object({ transactionId: prop.string() })],
    }),
  },
});
```

```typescript
import { PaymentForm } from './payment-form';

const payment = PaymentForm({
  amount: 99.99,
  onSuccess: (txn) => console.log('Payment complete:', txn),
});

await payment.render('#payment-container');
```

> **`Host`**

```typescript
import { initHost } from 'forgeframe';
import { PaymentForm } from './payment-form';

const host = initHost(PaymentForm, {
  consumerOrigins: ['https://shop.example.com'],
});

if (host) {
  const props = await host.ready;

  document.getElementById('total')!.textContent = `$${props.amount}`;
  document.getElementById('pay-btn')!.onclick = async () => {
    await props.onSuccess({ transactionId: 'TXN_123' });
    await host.close();
  };
}
```

The host starts with `initHost(Component, { consumerOrigins })`, reads its props from `await host.ready`, and calls controls such as `close()` on the `host` handle; see [Host Init with initHost](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/host-api.md#host-init-with-inithost). `consumerOrigins` is required. List the consumer origins for payment, auth, or account flows, and pass `'*'` only for widgets that any site may embed. `initHost()` returns `null` when the page is not opened by ForgeFrame.

---

## Step-by-Step Guide

### 1. Define a Component

> **`Consumer`**

`create()` returns a reusable component factory. Export it so the host page can import the same definition.

```typescript
// login-form.ts
import { create, prop, type PropsOf } from 'forgeframe';

export const LoginForm = create({
  tag: 'login-form',
  url: 'https://auth.example.com/login',
  dimensions: { width: 400, height: 350 },
  props: {
    email: prop.string().optional(),
    onLogin: prop.function({
      args: [prop.object({ id: prop.number(), name: prop.string() })],
    }),
    onCancel: prop.function({ args: [] }).optional(),
  },
  exports: prop.object({
    reset: prop.function({ args: [] }),
  }),
});

export type LoginProps = PropsOf<typeof LoginForm>;
```

<details>
<summary>Explanation</summary>

- **`tag`** (required): unique identifier for the component.
- **`url`** (required): URL of the host page.
- **`dimensions`**: width and height of the iframe or popup. Iframes accept CSS units. Popups accept numbers, numeric strings, or `px` strings; any other unit falls back to 500 pixels when opening, or to the current size when resizing.
- **`props`**: schemas for the props passed to the host. TypeScript infers the props from them: `onLogin` is required, so `LoginForm()` without props does not compile.
- **`exports`**: a schema for what the host passes to `host.export()`. It types `instance.exports`, and the consumer rejects exports that do not match.
- **`PropsOf<typeof LoginForm>`**: reads the props type back from the component; see [TypeScript](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/typescript.md).

</details>

### 2. Create the Host Page

> **`Host`**

The host page is served at the component's `url`. It starts the host runtime with `initHost()` and reads its props from `host.ready`.

```typescript
import { initHost } from 'forgeframe';
import { LoginForm } from './login-form';

const host = initHost(LoginForm, {
  consumerOrigins: ['https://app.example.com'],
});

if (host) {
  const props = await host.ready;

  if (props.email) (document.getElementById('email') as HTMLInputElement).value = props.email;

  document.getElementById('login-form')!.onsubmit = async (e) => {
    e.preventDefault();
    await props.onLogin({
      id: 1,
      name: 'John Doe',
    });
    await host.close();
  };

  document.getElementById('cancel')!.onclick = async () => {
    await props.onCancel?.();
    await host.close();
  };

  await host.export({
    reset: () => (document.getElementById('login-form') as HTMLFormElement).reset(),
  });
}
```

<details>
<summary>Explanation</summary>

- **`initHost(LoginForm, { consumerOrigins })`**: starts the host runtime. It validates the incoming props with the component's schemas and infers their types, so the host needs no separate props interface. `consumerOrigins` lists the consumer origins that may embed this page; `'*'` allows any. It returns `null` when the page is not opened by ForgeFrame.
- **`await host.ready`**: resolves to the consumer's props, and only those. Read props only after it resolves. Updates change this object in place, so read values from it when you need them. A top-level callback such as `props.onLogin` always calls the consumer's latest function, even from a saved copy; a callback nested in an object or array [stops working once an update replaces it](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/props.md#saved-callbacks).
- **`host.export()`**: sends the consumer the methods that the component's `exports` schema describes. The React example below calls `reset`.
- **`host.close()`**: closes the iframe or popup. Every host control lives on the `host` handle, so a prop may use any name except `then` and `children`.
- Defining a component with `create()` never starts a host, so importing the shared definition has no side effects.

</details>

### 3. Render the Component

> **`Consumer`**

In the consumer app, create an instance with props and render it.

```typescript
import { LoginForm } from './login-form';

const login = LoginForm({
  email: 'user@example.com',
  onLogin: (user) => console.log('User logged in:', user),
  onCancel: () => console.log('Login cancelled'),
});

await login.render('#login-container');
```

See [Instance Lifecycle](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/api-reference.md#instance-lifecycle) for URL resolution and for closing an instance during rendering.

### 4. Handle Events

> **`Consumer`**

Subscribe to lifecycle events through `instance.event`. `on()` and `once()` return an unsubscribe function, and each handler receives a typed payload.

```typescript
import { LoginForm } from './login-form';

const instance = LoginForm({ onLogin: (user) => console.log('Signed in:', user.name) });

instance.event.on('rendered', () => console.log('Login form is ready'));
instance.event.on('close', () => console.log('Login form closing'));
const stop = instance.event.on('error', (err) => console.error('Error:', err.message));
instance.event.on('exports', (exports) => console.log('Host exports:', exports));

await instance.render('#container');
stop();
```

A render emits `render`, `prerender`, `prerendered`, then `rendered`. A close emits `close`, then `closed`.

| Event | Payload | Emitted when |
|-------|---------|--------------|
| `render` | none | Rendering starts, after props are validated and the container is resolved, before any iframe, popup, or placeholder exists. Calling `close()` here, or in either loading event, stops the render |
| `prerender` | none | ForgeFrame is about to show the loading content; no template has run yet |
| `prerendered` | none | The loading content is in place, in the page or in the popup, and the host page is requested next (WebKit requests a popup's page as it opens). Both loading events also fire when nothing is shown. When a template throws or the popup is blocked, `render()` rejects and `prerendered` does not fire |
| `rendered` | none | The host initialized and the component is visible. The render has already succeeded, so a listener may call `close()`; code awaiting `render()` continues just after |
| `close` | none | Closing starts, from `close()`, the host's `close()`, the user closing the popup, the page removing the iframe, or the page being left while its popup is open |
| `closed` | none | Teardown finished. Always the last event; it also follows a failed render, without `close`. It does not fire after a render that failed before the `render` event or with `POPUP_BLOCKED`, because the instance stays open |
| `error` | `Error` | The handshake failed (such as `INIT_TIMEOUT`, or `VALIDATION` for props that cannot be sent), a reloaded host rejected the props, an export failed the `exports` schema (`VALIDATION`), the page moved an iframe that was opened with a `bodyParam` POST (`CLOSED`), or the host called `host.reportError()` (a plain `Error` with the host's message, and the original name and code in [`cause`](#errors)). Failures ForgeFrame detects are [`ForgeFrameError`](#errors)s. Other render failures only reject `render()` |
| `props` | props | A props update was committed and, when a live host is connected, acknowledged |
| `resize` | `Dimensions` | A resize from the consumer or the host was applied |
| `focus` | none | A focus request was applied to a mounted iframe or an open popup |
| `exports` | exports | The host called `host.export()`; `instance.exports` already holds the value |
| `cached` | none | The browser keeps the page, with this iframe, for the Back button. See [the back/forward cache](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/advanced.md#the-backforward-cache) |
| `restored` | `{ cachedMs }` | The browser showed the kept page again. `cachedMs` is how long it was kept, in milliseconds |

Only ForgeFrame emits these events: `instance.event` has no `emit`, `off`, or `removeAllListeners`. Subscribing to any other name throws, and the removed v1 names (`display`, `destroy`) name their replacement. After `closed`, ForgeFrame removes every listener; later subscriptions are accepted and never called.

Handlers run synchronously in registration order, and a handler registered twice keeps its first registration. A handler added during an emission first runs on the next emission, so a `once()` handler can rearm itself. A handler removed before its turn is skipped; if it is re-registered during the same emission, it waits for the next one. An unsubscribe function removes only the registration it created. Thrown errors and rejected promises are caught and logged.

To use exports as soon as they arrive:

```typescript
const exports = instance.exports ?? (await new Promise((resolve) => instance.event.once('exports', resolve)));
```

Declared props are never called by ForgeFrame, so a prop named `onClose` or `onError` is an ordinary callback for the host to call.

---

## React Integration (Optional)

React support lives in its own entry point, `forgeframe/react`. It needs `react` (16.8 or later; the tests run React 19), which is an optional peer dependency, so projects without React install nothing extra. The root `forgeframe` entry contains no React code and its types reference no React types. TypeScript resolves the subpath through the package `exports` map, so set `moduleResolution` to `bundler`, `node16` or `nodenext`; `node` (`node10`) resolution cannot find `forgeframe/react`.

### Basic Usage

This wraps the component from [step 1](#1-define-a-component), so the host page from step 2 serves it unchanged.

```tsx
import { useRef, useState } from 'react';
import { create, prop } from 'forgeframe';
import { createReactComponent, type ReactInstance } from 'forgeframe/react';

// The component from step 1. An app imports it from './login-form' instead.
const LoginForm = create({
  tag: 'login-form',
  url: 'https://auth.example.com/login',
  dimensions: { width: 400, height: 350 },
  props: {
    email: prop.string().optional(),
    onLogin: prop.function({
      args: [prop.object({ id: prop.number(), name: prop.string() })],
    }),
    onCancel: prop.function({ args: [] }).optional(),
  },
  exports: prop.object({ reset: prop.function({ args: [] }) }),
});

const Login = createReactComponent(LoginForm);

function App() {
  const [user, setUser] = useState<{ id: number; name: string } | null>(null);
  const login = useRef<ReactInstance<{ reset: () => void }>>(null);

  return (
    <div>
      <h1>My App</h1>
      <Login
        email="user@example.com"
        onLogin={(loggedInUser) => setUser(loggedInUser)}
        onRendered={() => console.log('Ready')}
        onError={(err) => console.error(err)}
        onClose={() => console.log('Closed')}
        instanceRef={login}
        className="login-frame"
        style={{ border: '1px solid #ccc' }}
      />
      <button onClick={() => login.current?.exports?.reset()}>Reset</button>
    </div>
  );
}
```

`createReactComponent(Component)` takes an optional second argument, `{ renderError }`, to replace the default error message. React DevTools shows the wrapper as `ForgeFrame(<tag>)`, here `ForgeFrame(login-form)`. Annotate a wrapper with `ReactComponentOf<typeof LoginForm>`.

The [React guide](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/react.md) covers the wrapper props, the `instanceRef` handle, how prop changes reach the host, error recovery, server rendering, React Server Components and Preact.

---

## Origin Security

`initHost()` requires `consumerOrigins`, and a component with a function `url` requires `hostOrigins`. [Origin Security](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/advanced.md#origin-security) defines both options and covers the matcher syntax, verification and the iframe sandbox.

---

## Documentation

The reference guides live in the repository's [docs wiki](https://github.com/jshsmth/forgeframe/blob/main/docs/_index.md):

| Guide | What it covers |
|-------|----------------|
| [Props System](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/props.md) | Prop schemas and their methods, Standard Schema libraries, defaults and other advanced definitions, URL and POST body props, updating props, and callback values |
| [Host Window API](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/host-api.md) | `initHost()`, the `host` handle and its controls, deferred init, peer discovery, and exporting data to the consumer |
| [Templates](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/templates.md) | Container and prerender templates for custom wrappers and loading states |
| [React Integration](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/react.md) | Wrapper props, the `instanceRef` handle, prop syncing, server rendering, React Server Components and Preact |
| [Script Tag](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/script-tag.md) | Loading ForgeFrame without a build step, integrity hashes, and self-hosting |
| [Advanced Features](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/advanced.md) | Popup windows, origin security and the iframe sandbox, pre-render checks, and nested components |
| [TypeScript](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/typescript.md) | Type inference from schemas, the typing helpers, and typing the host |
| [API Reference](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/api-reference.md) | Exports, component options, instance methods, instance lifecycle, and iframe styles and loading |
| [Comparison](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/comparison.md) | How ForgeFrame differs from zoid 11, zoid 10 and messaging libraries, and when to choose each |
| [Migrating from zoid](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/migrating-from-zoid.md) | How zoid options, props, events and `xprops` map to ForgeFrame, and what has no equivalent |
| [Upgrading from v2 to v3](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/migrating-v2-to-v3.md) | Every change from 2.x, what to send instead of each value that v3 rejects, and a prompt for coding agents |
| [Upgrading from 0.0.15 to v3](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/migrating-v0-to-v3.md) | Going straight from 0.0.15 to v3 in one step, with a complete before and after and a prompt for coding agents |
| [Upgrading to v2](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/migrating-v1-to-v2.md) | The first half of the way to v3 from any other 0.x or 1.x version |
| [Developing ForgeFrame](https://github.com/jshsmth/forgeframe/blob/main/docs/developing.md) | Repository setup, the dev page, checks, the project wiki, and the release workflow |

---

## Errors

Every error ForgeFrame raises is a `ForgeFrameError` with a `code`. Branch on the code: the message is for people and may change in any release. The standard `cause` holds the underlying failure, when there is one. Errors thrown by your own templates and by option functions such as `url` and `dimensions` reach you unchanged. The exception is the component's `validate` option, whose rejection becomes `VALIDATION` with the thrown value as `cause`. `closeAll()` also differs: it rejects with an `AggregateError` that holds the individual failures.

```typescript
import { ForgeFrameError } from 'forgeframe';

try {
  await instance.render('#container', 'popup');
} catch (error) {
  if (!(error instanceof ForgeFrameError)) throw error;
  switch (error.code) {
    case 'POPUP_BLOCKED': showAllowPopupsHint(); break;
    case 'INIT_TIMEOUT': showRetry(); break;
    case 'CANCELLED': break; // your own close() interrupted the render
    default: report(error);
  }
}
```

| Code | Meaning | Raised by |
|---|---|---|
| `POPUP_BLOCKED` | The browser refused to open the popup | `render()` |
| `INIT_TIMEOUT` | The initial handshake did not complete in time. On the consumer this is the `initTimeout` wait; when the host reported why it failed, the message includes the reason and `cause` holds it. On the host, the consumer never answered BOOTSTRAP or INIT | `render()`, the consumer and host `error` events, `host.ready` |
| `VALIDATION` | Invalid options, props, arguments or calls, including an unknown option, a prop that the component does not declare, and a second `render()` with different arguments; [values that cannot cross windows](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/props.md#values-that-cannot-cross), such as a `Map`, a click event, a `BigInt` or a cycle (for a `BigInt`, the encoder's `TypeError` is the `cause`) | `create()`, `initHost()`, `render()`, `updateProps()`, `resize()` of a cross-origin popup, the host's `export()`, `resize()` and `getPeerInstances()`, `host.ready`, remote calls |
| `VERSION_MISMATCH` | The other window runs a ForgeFrame version that cannot talk to this one: a consumer from another major version, or a request this version has no handler for | `initHost()`, any request to the other window |
| `ORIGIN_REJECTED` | A trust policy refused an origin or a window: a URL outside `hostOrigins`, a consumer outside `consumerOrigins`, a host origin change after render, a call from an unexpected window | `create()`, `render()`, `updateProps()`, `initHost()`, remote calls |
| `CANCELLED` | Your own `close()`, or an unmount by the React wrapper, interrupted `render()` | `render()` |
| `CLOSED` | The instance, the host or the other window is gone or no longer answering, including the host's `close()` or the user closing the popup during `render()`, an iframe that was moved and cannot reload, a retired callback reference, and an acknowledgement that timed out after initialization. An update rejected because its render failed has that failure as `cause` | `render()`, `updateProps()`, the consumer `error` event, remote calls, host controls, `host.ready` |
| `CAPACITY` | A size limit was reached: 500 distinct callbacks and promises per snapshot, the 1,000-reference recovery pool, the 500-reference peer relay, 500,000 functions and promises passed in calls that the other window still holds, or 100,000 that one widget passed to another, or 32 KB of channel metadata in `window.name`, which never holds props | `render()`, `updateProps()`, the host's `export()`, `getPeerInstances()` |

An error can also cross [as a value](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/props.md#errors-and-regular-expressions), for example as a callback's argument.

Codes cross windows: a prop update the host rejects arrives as `VALIDATION`, as a local rejection does. A remote callback or exported method that throws reaches the caller as a plain `Error` with its message and no `code`, because the failure is the application's. The original error's name, and its code when that is a string or a finite number, are in `cause`. An error the host reports with `host.reportError()` arrives the same way.

```typescript
import type { RemoteErrorCause } from 'forgeframe';

async function pay(onPay: () => Promise<void>) {
  try {
    await onPay();
  } catch (error) {
    const cause = (error as Error).cause as RemoteErrorCause | undefined;
    if (cause?.code === 'card_declined') return 'declined'; // your own code
    throw error;
  }
}
```

The message, name and code of an error that you throw are therefore visible to the site on the other side. ForgeFrame never sends the stack, the original `cause` or any other field.

---

## Versioning

ForgeFrame follows semantic versioning for its public API. Breaking changes ship only in a new major version; minor and patch releases add features and fix bugs without breaking existing callers. Error message text is not part of the API: branch on `ForgeFrameError.code` (see [Errors](#errors)). Read the [GitHub release notes](https://github.com/jshsmth/forgeframe/releases) before upgrading.

3.x is the only supported version. 2.x and older get no more fixes, so [upgrade to v3](#upgrading-to-v3). From 3.x on, each major version gets security and critical bug fixes for one year after the next major version is released.

In 3.x:

- **Any two 3.x versions work together.** Every 3.x release uses protocol 4, so the consumer and the host can be deployed at different times. A feature that the other side does not have yet fails at once with `VERSION_MISMATCH`.
- **Minor releases may add** error codes, lifecycle events, render contexts, options and host controls. The types `ForgeFrameErrorCode`, `EventType` and `ContextType` can therefore gain members, so give every `switch` on one of them a `default` branch. Objects that ForgeFrame hands out, such as `Host`, `ComponentInstance`, `ReactInstance`, `TemplateContext`, `PeerInfo` and event payloads, can gain members, so do not implement those types, and type only the members you use in a test double. Existing failures keep their codes. A code from a window that runs a later release can therefore be one that your types do not list.
- **Minimum supported versions** (browsers, Node.js for tooling, TypeScript) move only in a minor release, and the release notes say so. 3.0.0 needs TypeScript 5.0 or later.
- **A type may become stricter** in a minor or patch release, so that code which already failed at runtime stops compiling.
- **Input accepted by mistake may be rejected** in a minor or patch release, when accepting it leaked data or skipped validation. The release notes list each case.

---

## Upgrading to v3

Install the same major version in the consumer and the host, and deploy them together: a 3.x window does not connect to an older one. The host's `initHost()` then throws an error that says what to upgrade, and the consumer's `render()` times out.

| You use | Follow |
|---|---|
| 2.x | [Upgrading from v2 to v3](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/migrating-v2-to-v3.md) |
| 0.0.15, 0.0.16 or 0.0.17 | [Upgrading from 0.0.15 to v3](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/migrating-v0-to-v3.md), which is complete on its own |
| 1.x, or another 0.x version | [Upgrading to v2](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/migrating-v1-to-v2.md), then [Upgrading from v2 to v3](https://github.com/jshsmth/forgeframe/blob/main/docs/guide/migrating-v2-to-v3.md). You do not need to install 2.x in between |

Both v3 guides have a prompt for your coding agent.

---

## Browser Support

ForgeFrame ships ES2022 output and uses `Object.hasOwn`, so it needs Chrome 93, Firefox 92, Safari 15.4 or later. The script tag needs the same versions. For older targets, transpile and polyfill the npm package in your build pipeline. Its type declarations need TypeScript 5.0 or later, with `moduleResolution` set to `bundler`, `node16` or `nodenext`.

**Note:** Internet Explorer is not supported. If you require IE-era compatibility, use [`@krakenjs/zoid` 10](https://github.com/krakenjs/zoid); zoid 11 dropped it too.

---

## Developing ForgeFrame

[Developing ForgeFrame](https://github.com/jshsmth/forgeframe/blob/main/docs/developing.md) covers repository setup, the dev page, the checks, the project wiki and the release workflow. The [architecture guide](https://github.com/jshsmth/forgeframe/blob/main/docs/architecture/_index.md) and [callable reference](https://github.com/jshsmth/forgeframe/blob/main/docs/callables/_index.md) describe the implementation.

---

## License

MIT
