---
name: guide/host-api
title: Host Window API
desc: initHost(), the host handle and its controls, deferred init, and exporting data to the consumer.
tags: []
sources: []
created: 2026-11-16T03:15:22Z
updated: 2026-12-31T00:24:07Z
---

# Host Window API

In a host window, `initHost()` returns a `host` handle with the host controls, and `await host.ready` resolves to the consumer's props alone. Both are typed from the component passed to `initHost`; see [Typing the host](typescript.md#typing-the-host).

Props come from another origin. Render received strings with `textContent` or other DOM text properties, never by interpolating them into HTML.

The consumer component's `sandbox` option decides the iframe's sandbox attribute; popups are never sandboxed. See [Sandbox](advanced.md#sandbox).

## Host Init with initHost

`initHost()` is the only way to start the host runtime; `create()` never starts one, even in a window opened for its tag. `initHost()` reads channel metadata from `window.name`, checks the consumer origin against `consumerOrigins`, requests the initial props through origin-checked messaging, and validates them. It has two forms:

- `initHost(Component, { consumerOrigins, autoInit?, autoResize? })` takes the component returned by `create()`. It validates props with the component's schemas, infers their types, and throws if the window was opened for another component's tag.
- `initHost({ props, consumerOrigins, autoInit?, autoResize? })` accepts a window opened for any tag, for hosts that serve many components. `props` are host prop definitions, and the host receives only the props they declare. `props` is required; pass `props: 'unchecked'` to keep every delivered field, unvalidated. With shared prop definitions, this form also keeps `create()` and the consumer runtime out of a size-sensitive host bundle.

`consumerOrigins` is required in both forms. It takes a string, a `RegExp`, or an array of them; see [Origin Security](advanced.md#origin-security).

- Omitting it throws in every environment, before `initHost()` looks for a consumer, so a host page cannot ship open by accident.
- Pass `'*'` only for a host that any site may embed.
- An empty array allows none, so configuration that resolves to no origins fails closed.
- A disallowed consumer makes `initHost()` throw before any props are requested.

A tag-agnostic host types its props from its definitions, keyed by the props it receives:

```typescript
const amountProps = {
  amount: z.number().finite().default(1),
} satisfies PropsDefinition<{ amount: number }>;

const host = initHost({ props: amountProps, consumerOrigins });
```

`initHost()` returns a frozen `Host` handle:

| Member | Description |
|--------|-------------|
| `ready` | Resolves to the consumer's props once its verified bootstrap has passed validation. The object keeps its identity, and later updates are applied to it |
| `uid`, `tag` | This instance's identifiers |
| `consumerOrigin` | The consumer origin, checked against `consumerOrigins` before any props are requested and verified by the bootstrap once `ready` resolves |
| `close()`, `focus()`, `resize()`, `show()`, `hide()` | Host controls; see [Available Methods](#available-methods). They work before `ready` resolves |
| `export()`, `reportError()`, `getPeerInstances()` | Talk back to the consumer, which emits a reported error on its `error` event with the message, and the name and code in [`cause`](../../README.md#errors) |
| `onProps(handler)` | Observes prop updates; returns an unsubscribe function. It does not replay missed updates: see [When to subscribe](props.md#when-to-subscribe) |
| `init()` | Sends INIT when `autoInit` is `false`; see [Deferring INIT](#deferring-init) |
| `destroy()` | Tears down the host and tells the consumer the session ended |
| `on(event, handler)`, `once(event, handler)` | Observes `error`, `cached` and `restored`; see [Host events](#host-events). Returns an unsubscribe function |

### When initHost returns null or throws

`initHost()` returns `null`, so the page can also render standalone:

- without browser globals, such as on a server
- outside a ForgeFrame window
- for malformed channel metadata
- when the page has no parent or opener to talk to

Arguments are checked first, in every environment. A missing `consumerOrigins`, a tag-agnostic call without `props`, an unknown option, a v1 call shape such as `initHost(definitions, origins)`, or a bare `initHost()` throws, even on a standalone page or the server.

In a window opened by a consumer on another ForgeFrame major version, `initHost()` throws a `VERSION_MISMATCH` error that names the consumer's version and sends that consumer nothing. Upgrade consumer and host together.

### Restarting a host

Only one host can be active in a window. A second `initHost()` call throws while a host is starting or running. Call `host.destroy()` before starting again; a later `initHost()` creates a fresh runtime from the retained channel metadata. A start whose `ready` rejects releases the host before your rejection handler runs, so the handler can call `initHost()` again.

`host.destroy()` can be called more than once. The old handle's controls reject afterwards, and destroying a stale host never affects a newer one.

While no host is running after `destroy()`, the consumer's `updateProps()` calls resolve without sending anything. The next `initHost()` in that window starts with the latest props. See [Updating Props](props.md#updating-props).

Only channel metadata stays in `window.name`, so reloads and later host documents can reconnect and receive the latest props. Browser policies that clear window names across sites can prevent reconnection.

### Detecting a host window

`isHost()` returns `true` when a host runtime is active in this window, or when `window.name` holds a decodable ForgeFrame payload of any protocol version. A payload from an older or newer ForgeFrame counts, so the page reaches `initHost()` and its upgrade error instead of rendering standalone. It stays `true` after `destroy()`, because the channel metadata is kept for a restart.

It returns `false` outside a browser and for a name that has the ForgeFrame prefix but no valid payload. `initHost()` can still return `null` when `isHost()` is `true`, for example when no parent or opener is left, so check its result too.

### Host events

| Event | Payload | Emitted when |
|---|---|---|
| `error` | `ForgeFrameError` | The host could not start, or rejected an update; see [Host errors](#host-errors) |
| `cached` | none | The browser keeps the page around this iframe for the Back button |
| `restored` | `{ cachedMs }` | The browser showed that page again. `cachedMs` is how long it was kept, in milliseconds |

A host in a popup never emits `cached` or `restored`. See [the back/forward cache](advanced.md#the-backforward-cache) for what to do in each. Any other event name throws.

### Host errors

`host.on('error')` reports each failure once, always with a [`ForgeFrameError`](../../README.md#errors):

| Failure | `error` event | `host.ready` |
|---|---|---|
| The host's schemas reject the first props | The `VALIDATION` error | Rejects with the same error |
| The BOOTSTRAP request fails or its response is invalid | A start-up error | Rejects with that error's `cause` |
| INIT cannot be delivered | A start-up error | Already resolved |
| The host's schemas reject a later update | The `VALIDATION` error; the previous props stay | Already resolved |
| The host is destroyed before bootstrap completes | None | Rejects with `CLOSED` |

A start-up error's message starts with `Failed to initialize host component:`. Its `cause` is the original failure, and both have the same code. A BOOTSTRAP or INIT request the consumer never answers is `INIT_TIMEOUT`. First-render props the consumer cannot send, such as a cycle, fail BOOTSTRAP with the consumer's `VALIDATION` error.

If the host's schemas reject the first props, the host also tells the consumer why. The consumer keeps waiting without reporting an error, so a same-page `initHost()` retry can still connect. If none succeeds, `render()` rejects at its `initTimeout` with `INIT_TIMEOUT`. The message includes `Host initialization failed: ...`, and `cause` is the host's error with its code, such as `VALIDATION`. The consumer's single `error` event carries the same error.

### Deferring INIT

By default the host sends INIT as soon as `ready` resolves, which resolves the consumer's `render()`. To prepare the frame first, for example to hide or resize it, pass `autoInit: false` and call `host.init()` when ready:

```typescript
const host = initHost(LoginForm, { consumerOrigins, autoInit: false });
if (host) {
  await host.ready;
  await host.hide();
  host.init();
}
```

`init()` returns nothing and is safe to call twice, before `ready` resolves (INIT then waits for it), or after `destroy()`. It sends nothing if `ready` rejects. INIT delivery failures are reported through `host.on('error')`. If the host never calls `init()`, the consumer's `render()` rejects at its `initTimeout` with `INIT_TIMEOUT`. Reading props never sends INIT.

**Do not wait for the page to be drawn before `init()`.** An iframe has no layout until `init()` lets the consumer reveal it, and some browsers draw no frames in it until then. Code that first waits for `requestAnimationFrame()`, an `IntersectionObserver` or the end of an animation can therefore wait until `initTimeout`. Waiting for data, images you preload with `decode()`, or `document.fonts.ready` works. A popup, or an iframe with `loading="lazy"`, is drawn while it loads.

This also holds for code that runs before `initHost()`, such as an app that starts ForgeFrame after its first animation frame. When you cannot avoid the wait, show the iframe first. The loading content still covers the page's place until `init()`:

```typescript
const host = initHost(LoginForm, { consumerOrigins, autoInit: false });
if (host) {
  await host.ready;
  await host.show();
  await new Promise(requestAnimationFrame);
  host.init();
}
```

## Available Methods

```typescript
import { initHost } from 'forgeframe';
import { LoginForm } from './login-form';

const host = initHost(LoginForm, { consumerOrigins: ['https://app.example.com'] });
if (host) {
  // Subscribe before the first await, so that no update is missed.
  const stop = host.onProps((newProps) => { /* the first props, then each update */ });
  const props = await host.ready;

  props.email;
  await props.onLogin({ id: 1, name: 'Ada' });

  host.uid;
  host.tag;
  host.consumerOrigin;
  host.getConsumerWindow();

  await host.close();
  await host.focus();
  await host.resize({ width: 500, height: 400 });
  await host.show();
  await host.hide();

  await host.reportError(new Error('Something failed'));
  await host.export({ reset: () => undefined });

  const peers = await host.getPeerInstances();
  stop();
}
```

`onProps()` does not replay. An update that arrives before you subscribe never reaches the handler. Subscribe before you await `ready`, or right after it with no other `await` between. If you must subscribe later, read the object that `ready` resolved to when you subscribe: it is updated in place, so it is always current. See [When to subscribe](props.md#when-to-subscribe).

`resize()` takes `width`, `height` or both, each a CSS string or a finite number of pixels. It rejects anything else with `VALIDATION`, such as `NaN` from a failed measurement.

### The consumer's window

`host.getConsumerWindow()` returns the window of the page that embeds the widget. Use it when that page also runs code that talks `postMessage` without ForgeFrame, such as an analytics or chat script. Props and exports are the better choice for everything else.

> **`Host`**

```typescript
const host = initHost(LoginForm, { consumerOrigins });
if (host) {
  await host.ready;
  host.getConsumerWindow()?.postMessage({ type: 'login-shown' }, host.consumerOrigin);
}
```

> **`Consumer page`**

```typescript
window.addEventListener('message', (event) => {
  if (event.origin !== 'https://accounts.example.com') return;
  if (event.data?.type === 'login-shown') console.log('Login form shown');
});
```

- **When:** it returns `null` before `ready` resolves, when `ready` rejects, and after `destroy()`. In between it is the window that ForgeFrame verified. A reloaded or moved widget starts a new host, which has its own.
- **These messages skip every ForgeFrame check.** No schema checks them, no error reports a lost one, and the receiver must check `event.origin` itself, as above.
- **Always pass `host.consumerOrigin`, never `"*"`.** The window stays the same object when it goes to another site. With `"*"`, that site would get your message; with the origin, the browser drops it.

### Focus

`focus()` resolves once this window has focus and is displayed, or after a short wait, so the host can then focus its own element. It resolves without waiting when the consumer page has no focus to pass on. WebKit ignores `focus()` on elements in a cross-origin iframe until that frame has user activation, which can arrive a few frames later, so check `document.activeElement` and retry if the focus must land.

### Sizing the iframe to its content

Pass `autoResize: true` to keep the iframe as tall as the host page's content. Pass an object to follow the width as well, or one element instead of the page:

```typescript
initHost(LoginForm, { consumerOrigins, autoResize: true }); // the height

initHost(LoginForm, {
  consumerOrigins,
  autoResize: { height: true, width: true, element: '#card' },
});
```

| Field | Effect |
|---|---|
| `height` | Keeps the iframe as tall as the content |
| `width` | Keeps the iframe as wide as the content wants to be |
| `element` | A CSS selector for the element to follow. Without it, the whole page is followed |

Set `height`, `width` or both to `true`; a side you leave out stays as the consumer set it. Following starts once `ready` resolves. The consumer emits `resize` each time, with the size of the iframe including its border and padding. Popups ignore the option. A size the consumer sets with `resize()` lasts until the content's size next changes.

For the size to match the content:

- **Start the host page with `<!doctype html>`.** Without it, some browsers never let the page get shorter than the iframe.
- **Do not size anything from the viewport,** for example with `min-height: 100vh`, `height: 100%` or `width: 100vw`. The content's size would follow the iframe's. If it does not settle, `autoResize` stops and logs a console warning.
- **Leave room for content outside the normal flow.** Absolutely positioned elements, such as an open dropdown, and margins on `html` are not counted. Neither are glyphs that are taller than their line, which `line-height: 1` can cause: the iframe then shows a scroll bar for the few pixels that stick out.

#### Following the width

A page is as wide as its iframe, so ForgeFrame measures how wide the content would be if nothing limited it:

- **Text wants to be on one line.** A paragraph makes the iframe as wide as its container on the consumer's page, and then wraps. Set a `max-width` in pixels on the content to stop it earlier.
- **The iframe is never wider than its container,** unless you give it a `max-width` of your own. Content that cannot get narrower scrolls inside it.
- **Percentages do not count.** `width: 50%` is a share of the width being looked for, so that element counts as wide as its content.
- **An empty page or a size container has no width.** With `container-type: inline-size`, the width never depends on the content. The iframe then keeps its width, and only the height is followed. Give the container a width in pixels, or put it inside an element that has one.
- **Two layouts can want each other's width.** With `@media (min-width: 450px)`, content that is 500 pixels wide below that width and 300 above it never settles. `autoResize` stops with the warning.

To measure, ForgeFrame gives the page or the element another inline width for a moment, and takes it off before the browser draws. Each change of the page costs an extra layout, or a few with `element`, so follow the width only where you need it. Changes that keep giving the same size are measured less often, down to twice a second.

Your page can notice the other width in a few ways. A `MutationObserver` that watches the `style` attribute sees it. A frame inside your page can get a `resize` event, and in WebKit a frame from another site can lose its scroll position. In a container query, an animation can fire `animationstart` or `animationcancel` again, but it does not play again.

#### Following one element

Only the element's own box counts, without its margins or anything around it. The selector is looked up again after each change of the page:

- **Nothing matches yet:** the iframe keeps its size, and a console warning says so after 10 seconds. The element is followed once it appears.
- **Another element matches:** that one is followed from then on.
- **The element is removed:** the iframe keeps its last size.

**Leave no space around the element.** The iframe gets exactly the element's size, so space above it or to its left pushes its far edges out of view, and desktop browsers can show scroll bars. Browsers give `body` a margin of 8 pixels, so remove it, and put the space inside the element:

```css
body { margin: 0; }
#card { padding: 8px; }
```

An element whose width does not depend on the page, such as a card with `width: 400px`, gives the iframe that width.

#### Measuring the content yourself

Measure it yourself for anything else, such as a limit on the height. An iframe has no layout while it loads, unless it uses `loading="lazy"`. If you measure the page just after `ready`, `scrollHeight` is `0` in Chromium and Firefox. In WebKit it is the height of the page at zero width, which is too tall when text wraps. `host.resize()` applies the value it gets, so the iframe collapses or grows too tall.

Resize from a `ResizeObserver`, and skip measurements taken without a width. The same rules apply:

```typescript
const host = initHost(LoginForm, { consumerOrigins });
if (host) {
  await host.ready;
  renderForm();

  new ResizeObserver(() => {
    if (window.innerWidth === 0) return; // the iframe has no layout yet
    const height = Math.min(document.documentElement.offsetHeight, 600);
    host.resize({ height }).catch(() => {
      // The instance closed.
    });
  }).observe(document.documentElement);
}
```

The observer runs when the iframe is revealed, and again when the content changes. When you add content below the visible part of the iframe, for example to a page that starts empty, also call `requestAnimationFrame(() => {})`: WebKit may otherwise draw no frame, and an observer runs only when one is drawn. `autoResize` does this for you, except for changes inside a shadow root or through `insertRule()` and `adoptedStyleSheets`.

`await host.show()` before measuring is not enough. In Firefox, a host on another site can receive the answer before its new layout.

### Peer discovery

`getPeerInstances()` lists other instances rendered by the same consumer. It is opt-in through the component's `peers` option in `create()`:

| `peers` | Effect |
|---|---|
| Omitted | The component's instances are never listed, and its hosts' `getPeerInstances()` rejects with an error naming the component and the option |
| `'same-origin'` | Its hosts can discover peers, and its instances are listed to hosts verified at the same origin as their own host |
| An origin matcher | As `'same-origin'`, and its instances are also listed to hosts at matching origins, such as sibling subdomains |

Admission is one-way: the matcher on the listed component decides who may see it. Hosts with an opaque origin, such as sandboxed frames without `allow-same-origin`, neither discover peers nor are listed, even when a matcher matches.

The call lists instances of the host's own component tag. Pass `{ allTags: true }` to add other tags; only components that set `peers` are included. It resolves to `PeerInfo[]`, each with `uid`, `tag`, and `exports`. A peer whose host is still loading is listed without exports; call `getPeerInstances()` again once it is ready.

Peer exports keep data and nested methods. Methods return promises and survive unrelated prop updates. They reject after the peer replaces its exports or reconnects, so call `getPeerInstances()` again then. Discovery counts toward the relay limit in [Callback Capacity](props.md#callback-capacity).

#### Calls between widgets

The consumer relays calls to a peer's exports. Their arguments and results follow the [rules of every call](props.md#cross-window-callback-values), so they can also hold functions, promises, errors and regular expressions:

```typescript
// Cart widget: exports a method that takes a listener and returns a function.
import { initHost, prop } from 'forgeframe';

const consumerOrigins = ['https://shop.example.com'];
const cart = initHost({ props: {}, consumerOrigins });
const listeners = new Set<(total: number) => Promise<void>>();
if (cart) {
  await cart.ready;
  await cart.export({
    watchTotal: (listener: (total: number) => Promise<void>) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  });
}
```

```typescript
// Checkout widget: finds the cart and listens to it.
import { initHost } from 'forgeframe';

type CartExports = {
  watchTotal(listener: (total: number) => void): Promise<() => Promise<void>>;
};

const consumerOrigins = ['https://shop.example.com'];
const checkout = initHost({ props: {}, consumerOrigins });
if (checkout) {
  await checkout.ready;
  const peers = await checkout.getPeerInstances({ allTags: true });
  const cart = peers.find((peer) => peer.tag === 'cart')?.exports as CartExports;
  const stop = await cart.watchTotal((total) => {
    document.querySelector('#total')!.textContent = String(total);
  });
  document.querySelector('#pay')!.addEventListener('click', () => stop());
}
```

- **Who can call a function.** Only the peer that got it, for as long as that peer holds it. The consumer relays the call but its own code never gets the function. A peer can wrap the function in one of its own and pass that on, as with any function you hand to other code, so give a peer only what it may use.
- **Checks.** A declared [`args` or `returns` schema](props.md#checked-callbacks) in the exporting component's `exports` applies on the page and in a host started with that component. A host started with `props` checks nothing it receives from a peer, so treat it as untrusted input.
- **Lifetime.** A function is freed when the other widget no longer uses it. When either widget closes, reloads or moves, open calls and promises between the two reject with `CLOSED`, and so do calls to functions that the other one still holds. After Back, they continue.
- **Limit.** One widget can have 100,000 functions and promises in another widget at a time. The next call that passes one rejects with `CAPACITY`. Each pair of widgets has its own share, so a widget cannot use up that of another widget or of the page.

## Exporting Data to Consumer

The host can export data and methods for the consumer to call. Describe them with the component's `exports` schema, which types both sides and is checked on every export.

> **`Shared definition`**

```typescript
export const MyComponent = create({
  tag: 'my-component',
  url: 'https://widgets.example.com/form',
  exports: prop.object({
    validate: prop.function({ args: [], returns: prop.boolean() }),
    getFormData: prop.function({
      args: [],
      returns: prop.object({ email: prop.string() }),
    }),
  }),
});
```

> **`Host`**

```typescript
const host = initHost(MyComponent, { consumerOrigins });
if (host) {
  await host.export({
    validate: () => document.querySelector('form')!.checkValidity(),
    getFormData: () => ({
      email: document.querySelector<HTMLInputElement>('#email')!.value,
    }),
  });
}
```

> **`Consumer`**

```typescript
const instance = MyComponent();
await instance.render('#container');

// render() can resolve before the host's export arrives.
const exports =
  instance.exports ?? (await new Promise((resolve) => instance.event.once('exports', resolve)));

const isValid = await exports.validate(); // boolean
const data = await exports.getFormData();
```

Do not read `instance.exports` just after `render()`: the host exports after `ready`, so the value can still be `undefined`, and `instance.exports?.validate()` then does nothing. The `exports` event does not fire if the host never exports.

`export()` is the one way to send data to the consumer; it bridges functions and `Date` values, and exported methods always return promises on the consumer. To push events instead, call a callback prop the consumer passed in.

The consumer validates each export against `exports` before it replaces `instance.exports` and emits `exports`. An invalid export keeps the previous exports, rejects the host's `export()` with a `VALIDATION` error carrying the schema's message, and emits that error on the consumer. The host releases the callbacks of the rejected export.

A host started with `initHost(MyComponent, ...)` checks its exports before sending them, so an invalid export rejects there and never reaches the consumer. The tag-agnostic `initHost({ props, consumerOrigins })` has no exports schema and leaves the check to the consumer.

The schema validates only: like a prop schema, it must return a valid value unchanged, so transforms are rejected. Describe methods with `prop.function({ args, returns })`, which [checks their arguments and results](props.md#checked-callbacks), because Zod's `z.function()` returns a wrapper rather than the exported function. Keep unknown keys; Zod objects strip them unless declared loose. Without `exports`, exports are `unknown` and not validated.
