---
name: guide/advanced
title: Advanced Features
desc: Popup windows, origin security and sandboxing, pre-render checks, and nested components.
tags: []
sources: []
created: 2026-11-16T03:15:22Z
updated: 2026-12-30T12:29:38Z
---

# Advanced Features

This page covers rendering in a popup, the origin and sandbox trust options, checks that run before a render, and components nested inside a host.

## Popup Windows

Pass `'popup'` to `render()`, or set `context: 'popup'` on the component:

```typescript
const PopupComponent = create({
  tag: 'popup-component',
  url: 'https://widgets.example.com/popup',
  context: 'popup',
});
```

If the browser blocks the popup, `render()` rejects with `POPUP_BLOCKED` and leaves the instance open, so you can fall back to an iframe on the same instance:

```typescript
try {
  await instance.render('#container', 'popup');
} catch (error) {
  if (!(error instanceof ForgeFrameError) || error.code !== 'POPUP_BLOCKED')
    throw error;
  await instance.render('#container', 'iframe');
}
```

### Opening the popup before asynchronous work

Browsers allow a popup only right after a user action. If you first need to create an order or fetch a token, open a blank popup in the click handler and pass it to `render()` when you are ready:

```typescript
button.addEventListener('click', async () => {
  const popup = window.open('', '', 'width=420,height=560');
  try {
    const order = await createOrder();
    await PaymentForm({ orderId: order.id }).render('#container', 'popup', {
      window: popup,
    });
  } catch (error) {
    popup?.close();
    throw error;
  }
});
```

- **Which window:** a blank popup that this page opened and that no other instance uses. Any other window rejects with `VALIDATION`. Leave out `noopener`, which makes `window.open()` return `null`.
- **Blocked popup:** `window.open()` returned `null`, so `render()` rejects with `POPUP_BLOCKED`, and the iframe fallback above works. An `undefined` window means that ForgeFrame opens the popup itself.
- **Closed popup:** if the user closed it while you were waiting, `render()` rejects with `CLOSED` and leaves the instance open.
- **Loading content:** you can draw your own in `popup.document` while you wait. ForgeFrame replaces it with its loading content when it renders. To keep yours until the host page arrives, return `null` from [`popupPrerenderTemplate`](templates.md#popup-loading-content).
- **Size and position:** the popup keeps those you opened it with; `dimensions` and `popupFeatures` do not apply.
- **Closing:** the instance closes the popup as it closes one that it opened. If your own work fails first, or `render()` rejects and [leaves the instance open](api-reference.md#instance-lifecycle), close it yourself, as above.

The [React component](react.md) renders when it mounts and has no option for this. Call `render()` on an instance instead.

### Popup position

A popup opens centered over your page's window. Set `popupFeatures` to place it elsewhere on the screen, in CSS pixels:

```typescript
import { create } from 'forgeframe';

const SignInPopup = create({
  tag: 'sign-in-popup',
  url: 'https://accounts.example.com/sign-in',
  context: 'popup',
  dimensions: { width: 420, height: 560 },
  // Beside the left edge of the page's window, wherever the user moved it
  popupFeatures: () => ({ left: window.screenX + 20, top: window.screenY + 80 }),
});
```

- **`left` and `top`** are the only features, as an object or as a function of the props that runs each time the popup opens. A side that you leave out stays centered.
- **Size** still comes from `dimensions`.
- **Off the screen:** browsers move a popup back onto the screen. On a second screen, `left` and `top` can be negative. Chromium keeps the popup on the screen of the page's window unless the user allowed window management. Safari's positions on several screens are [reported as unreliable](https://developer.mozilla.org/en-US/docs/Web/API/Window/open#browser_compatibility).
- **`noopener` and `noreferrer`** throw `VALIDATION`, because the popup and your page could no longer reach each other. So does any other name.
- **Not offered:** current versions of Chromium and Firefox ignore `resizable`, `scrollbars`, `location`, `toolbar`, `menubar`, `status` and `fullscreen`. The user can always resize the popup and see its address.
- **Ignored** for an iframe, and for a popup that you opened yourself: give those features to your own `window.open()`.

### Popup size and lifetime

After the popup initializes, ForgeFrame removes the loading content, including custom prerender content, and the default loading wrapper from the consumer mount. Caller-owned elements and custom container-template shells stay.

Browsers do not let one origin resize another origin's window, so resize a cross-origin popup from the host:

- `host.resize()` resizes the popup's own window and then notifies the consumer.
- `instance.resize()` throws a `VALIDATION` error for a cross-origin popup, without emitting `resize`. For a popup that is not open, it does nothing.
- Popup dimensions are those of the content area, on open and on resize. The title and location bars are added to them.
- Browsers can ignore resize requests, for example for a popup opened as a tab.

To finish a popup from its own page, report the result and then close: `await props.onDone(result)` followed by `await host.close()`. The `await` also tells the page whether the callback failed. A call made from the popup's `pagehide` listener can be lost; the consumer's `close` event covers that case.

A popup closes when the user reloads the consumer page or leaves it: ForgeFrame closes the instance and its popup. It does so even if the browser keeps the page for the Back button, so a restored page shows a closed instance and has already seen its `close` event. When the user closes the whole tab, the browser decides: Chrome, for example, keeps the popup open. The popup also stays open when the page crashes. Its calls to the consumer then reject with `CLOSED`.

`initTimeout` also runs while a popup shows a page that does not call `initHost()`, such as a sign-in page before the widget. A visitor who needs longer sees the popup close while they type. Call `initHost()` on the first page too, or raise `initTimeout`.

The popup shows a spinner until the host page arrives. See [Popup loading content](templates.md#popup-loading-content) to replace it.

If your page sends a `Cross-Origin-Opener-Policy` header, use `same-origin-allow-popups`; `same-origin` disconnects popups from another origin in every browser. In Safari, two kinds of popup disconnect under both values, because they start from a blank window: one with [`bodyParam`](props.md) props, and one you [opened yourself](#opening-the-popup-before-asynchronous-work). `render()` then rejects with `CLOSED`.

## The Back/Forward Cache

When a visitor leaves a page, the browser can keep it in memory and show the same page again after Back. An iframe widget then comes back as the visitor left it: an old price, an expired session, a half-finished payment. Both sides can react:

```typescript
import { create, initHost, prop } from 'forgeframe';

const Checkout = create({
  tag: 'checkout',
  url: 'https://pay.example.com/checkout',
  props: { amount: prop.number() },
});

// On the consumer page
const instance = Checkout({ amount: 10 });
instance.event.on('restored', async ({ cachedMs }) => {
  if (cachedMs > 60_000) await instance.updateProps({ amount: 12 });
});

// In the host page
const host = initHost(Checkout, { consumerOrigins: 'https://shop.example.com' });
host?.on('cached', () => sessionStorage.setItem('leftAt', String(Date.now())));
host?.on('restored', ({ cachedMs }) => {
  if (cachedMs > 15 * 60_000) location.reload();
});
```

- **`cached`** runs as the page is left. Only short synchronous work is certain to finish.
- **`restored`** runs when the page is shown again. `cachedMs` includes time in which the device slept.
- **A `restored` may never follow.** The browser can discard a kept page at any time, and then loads it again from the start. Do not wait for `restored` to undo something important.
- An ordinary load, reload or navigation emits neither. They come from an instance between `render` and `close`, and from a host until `destroy()`.
- **Popups emit neither**, because a popup closes when the page that opened it is left. See [Popup size and lifetime](#popup-size-and-lifetime).

ForgeFrame itself never stops a browser from keeping the page. An `unload` listener or a `Cache-Control: no-store` header can, on either page.

**Open work continues.** Calls and updates that were waiting finish after the page is restored, and one made in a `cached` handler is sent then. Timeouts start again, so the time in the cache does not count. Some browsers lose messages while they keep a page, so ForgeFrame sends unanswered ones again, and each callback still runs once. If the answer can no longer be found, for example after more than 50 calls at once or very large answers, the call rejects with `CLOSED` and the callback may have run.

A call made while the page is kept also rejects with `CLOSED` if the callback was replaced meanwhile, for example by `updateProps()`. It has then run neither callback, and the page can call the new one.

**A popup that goes to another page and back** works the same way. When the visitor returns from a bank page, both windows send what was not answered. A call that waits longer than about 20 seconds for a popup elsewhere rejects with `CLOSED`, and an update after 10 seconds. An update that failed this way still reaches the page when it returns. If the popup showed another page that calls `initHost()` in between, the earlier page gets the current props when it returns, and `exports` is empty on the consumer. Export them again:

```typescript
window.addEventListener('pageshow', (event) => {
  if (event.persisted) void host?.export(exports);
});
```

## Origin Security

Each side lists the origins it trusts, and `'*'` is the explicit opt-in for any origin:

| Option | Set on | What it lists | When omitted |
|---|---|---|---|
| `hostOrigins` | `create()` | The host origins the consumer renders and messages | A static `url` trusts its own origin; a function `url` makes `create()` throw |
| `consumerOrigins` | `initHost()` | The consumer origins that may embed and initialize the host | `initHost()` throws |
| `peers` | `create()` | The host origins that may discover this component's instances, or `'same-origin'`; see [peer discovery](host-api.md#peer-discovery) | Peer discovery is off |

Use `hostOrigins` and `consumerOrigins` together for payment, auth, account, and other sensitive workflows.

- **Function URLs:** every URL the function returns must match `hostOrigins`. A URL built from props, a query string or tenant data therefore cannot point the consumer at an unlisted origin. `hostOrigins: '*'` trusts any http(s) origin the function returns.
- **Open hosts:** `consumerOrigins: '*'` admits any http(s) consumer. The host still binds the exact origin the browser verified, and `host.consumerOrigin` and outbound messages use that origin.

```typescript
// secure-component.ts, shared by the consumer and the host
export const SecureComponent = create({
  tag: 'secure',
  url: 'https://secure.example.com/widget',
  props: {
    accountId: prop.string(),
    onComplete: prop.function({ args: [prop.object({ ok: prop.literal(true) })] }),
  },
  hostOrigins: 'https://secure.example.com',
});

// A URL computed from props needs the host origins it may return
export const TenantWidget = create({
  tag: 'tenant-widget',
  url: (props) => `https://${props.tenant}.widgets.example.com/embed`,
  hostOrigins: 'https://*.widgets.example.com',
  props: { tenant: prop.string().pattern(/^[a-z0-9-]+$/) },
});
```

On the host page, pass the component and the consumer allowlist to `initHost`:

```typescript
const host = initHost(SecureComponent, {
  consumerOrigins: [
    'https://app.example.com',
    'https://*.app.example.com',
    /^https:\/\/[a-z0-9-]+\.partner\.example$/,
  ],
});

// A widget meant to be embedded anywhere says so explicitly
const publicHost = initHost(PublicWidget, { consumerOrigins: '*' });
```

### Origin patterns

`hostOrigins`, `consumerOrigins`, `peers` and the [`deliverTo` prop option](props.md#advanced-prop-definitions) accept a string, a `RegExp`, or an array mixing them, including a readonly `as const` array. An origin is a scheme, host and port.

| Pattern | Matches |
|---|---|
| `'https://app.example.com'` | That exact origin |
| `'https://*.example.com'` | One or more labels in place of `*`: `https://app.example.com` and `https://a.b.example.com`, but not `https://example.com`, `https://evilexample.com` or `http://app.example.com`. The scheme and port must match exactly |
| `'*'` | Any origin |
| A `RegExp` | Anything more flexible. Anchor it with `^` and `$`: an unanchored `/https:\/\/example\.com/` also matches `https://example.com.evil.com` |

A string that could never match throws a `VALIDATION` error that names the problem:

| Rejected | Why |
|---|---|
| `'example.com'`, `'*.example.com'` | No scheme |
| `'https://app.example.com/'` | An origin has no path |
| `'https://*example.com'`, `'https://app.example.com*'`, `'https://api.*.example.com'` | `*` stands only for leading host labels |
| `'https://App.example.com'`, `'https://example.com:443'`, `'https://*.example.com:443'` | Browsers report a lowercase host and no default port |

Empty or blank strings, `null`, and other values also throw, so a missing setting such as `process.env.CONSUMER_ORIGIN || ''` cannot silently trust every origin. An empty array throws for `hostOrigins`, `peers`, and `deliverTo`. For `consumerOrigins` it is valid and admits no consumer, so configuration that resolves to nothing fails closed.

`create()` copies its origin lists, so changing an array afterwards has no effect.

No pattern, including `'*'` or a match-all `RegExp`, ever admits an opaque (`"null"`) origin, such as a document sandboxed without `allow-same-origin`. Every opaque document serializes the same way, so the origin cannot identify a peer.

### Consumer verification

The host verifies the consumer by requiring a response from the expected parent or opener window at its exact origin. Verification works with `Referrer-Policy: no-referrer` and after full-page host navigation.

- If the origin is not allowed, `initHost()` throws `ORIGIN_REJECTED` before any props are requested. The consumer's `render()` rejects with `INIT_TIMEOUT` after its `initTimeout`.
- If the consumer cannot complete the handshake, `host.ready` rejects.

As defence in depth, a host can also send a `Content-Security-Policy: frame-ancestors` header; ForgeFrame does not set it.

### Sandbox

The `sandbox` component option sets the iframe's sandbox attribute:

| `sandbox` | Iframe attribute |
|---|---|
| Omitted | `allow-scripts allow-same-origin allow-forms allow-popups` |
| A string | Written as given. It must include `allow-scripts`, because the host runs script to call `initHost()`, and `allow-same-origin`, because without it the host has an opaque origin that no allowlist admits. Other tokens are left to the browser |
| `false` | No sandbox attribute |

```typescript
const Checkout = create({
  tag: 'checkout',
  url: 'https://pay.example.com/checkout',
  sandbox: 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox',
});
```

The default blocks some things that a visitor can click in the widget. The click then does nothing, and ForgeFrame cannot see that it was blocked. Add the token for what your host page does:

| The host page | Token to add |
|---|---|
| Downloads a file, such as an invoice | `allow-downloads` |
| Calls `alert()`, `confirm()`, `prompt()` or `print()` | `allow-modals` |
| Takes the visitor to another page with `target="_top"`, such as a bank | `allow-top-navigation-by-user-activation` |
| Opens a tab or window that must not have these limits itself | `allow-popups-to-escape-sandbox` |

- **Same-origin hosts:** the default protects only against a cross-origin host. It combines `allow-scripts` and `allow-same-origin`, which lets a same-origin host remove its own sandbox.
- **Popups:** they are never sandboxed, because `window.open()` cannot apply a sandbox. A component that sets `sandbox` still renders popups, without a warning.
- **Invalid values:** `create()` throws for any other value, and for `attributes.sandbox` in any letter case. A computed `attributes` function that returns `sandbox` rejects `render()` before an iframe is created.

## Pre-render Checks

Use the component `validate` option to check props before anything opens. `render()` runs schema validation and then `validate({ props })`, before it resolves the URL or creates an iframe or popup. Throw to stop the render. `updateProps()` runs `validate` on the next props too. Props that `validate` changes are [checked against their schemas again](props.md#updating-props).

`validate` must be synchronous. If it returns a promise, as an `async` function does, the call rejects with `VALIDATION`. Do asynchronous checks before calling `render()` or `updateProps()`.

```typescript
// feature-component.ts
import { create, prop } from 'forgeframe';

export const FeatureComponent = create({
  tag: 'feature',
  url: 'https://widgets.example.com/feature',
  props: { userId: prop.string().optional() },
  validate: ({ props }) => {
    if (!props.userId) throw new Error('User must be logged in');
  },
});
```

```typescript
import { FeatureComponent } from './feature-component';

await FeatureComponent({ userId: currentUser?.id }).render('#container');
```

**`validate` runs only on the consumer.** `initHost(Component)` checks the incoming props against their schemas, but it never calls `validate`. An allowed consumer page controls its own code, so it can skip `validate`. Treat it as early feedback for the embedding page, and check any rule that security depends on again on the host, after `await host.ready`, or on your server.

```typescript
import { initHost } from 'forgeframe';
import { FeatureComponent } from './feature-component';

const host = initHost(FeatureComponent, { consumerOrigins: ['https://app.example.com'] });
if (host) {
  const props = await host.ready;
  if (!props.userId) throw new Error('User must be logged in');
}
```

This checks the first props only. When later updates matter, check them in a `host.onProps()` handler too. The handler runs after the update is applied and cannot reject it, and an error it throws is only logged. If the check fails, stop the protected action yourself, for example with `host.close()`.

## Nested Components

A host page renders child components the same way a consumer does: it imports the child's definition and calls it. The child page starts its own host and allows the parent host's origin.

> **`Parent host`**

```typescript
import { initHost } from 'forgeframe';
import { CardField } from './shared/card-field';
import { Checkout } from './shared/checkout';

const host = initHost(Checkout, { consumerOrigins: ['https://shop.example.com'] });
if (host) {
  await host.ready;
  await CardField({ onValid: () => {} }).render('#card-container');
}
```

> **`Child host page`**

```typescript
import { initHost } from 'forgeframe';
import { CardField } from './shared/card-field';

// The child's consumer is the parent host page.
const host = initHost(CardField, { consumerOrigins: ['https://checkout.example.com'] });
```

The child sees only what its parent gives it. To pass a value of the outer page to the child, or the child's methods to the outer page, hand them on in the parent host:

> **`Parent host`**

```typescript
const props = await host.ready;
const card = CardField({ currency: props.currency, onValid: props.onCardValid });
card.event.on('exports', ({ clear }: { clear: () => Promise<void> }) => {
  void host.export({ clearCard: () => clear() });
});
await card.render('#card-container');
```

## Hot Reload

Each tag can be defined once per page. A second `create()` with the same tag throws `VALIDATION` ("already registered"). A development server with hot module replacement can run an edited definition file again while ForgeFrame stays loaded. In Vite this happens when a module that imports the definition accepts hot updates, as React components do under Fast Refresh. The edit then triggers this error and the page keeps the old definition.

Keep definitions in their own file and reload the page when that file changes. In Vite, add this to the end of the definition file:

```javascript
if (import.meta.hot) {
  import.meta.hot.accept(() => location.reload());
}
```

Vite still logs the error once, just before the reload. `import.meta.hot.invalidate()` is not enough: when an importing module accepts hot updates, Vite runs that module again instead of reloading the page. Production builds remove the block. Edits to files that only import a definition hot reload as usual.

The rule also applies on a server. If the error comes from server rendering, restart the development server.
