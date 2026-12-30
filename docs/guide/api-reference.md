---
name: guide/api-reference
title: API Reference
desc: Package exports, component options, instance methods, lifecycle, and iframe styles.
tags: []
sources: []
created: 2026-11-16T03:15:22Z
updated: 2026-12-30T12:29:38Z
---

# API Reference

A summary of the package's exports, component options and instance methods. Error codes are listed in the [README](../../README.md#errors).

## Exports

ForgeFrame has named exports only. Use `import * as ForgeFrame from 'forgeframe'` if you prefer a namespace. The [script tag](script-tag.md) puts the root exports on `window.ForgeFrame`.

```typescript
import {
  create,               // Create a component
  closeAll,             // Close every live instance
  initHost,             // Start the host runtime; await host.ready before reading props
  isHost,               // Whether a host is active or this window holds a ForgeFrame payload
  prop,                 // Prop schema builders
  ForgeFrameError,      // The error ForgeFrame raises; branch on error.code
  VERSION,              // Library version
} from 'forgeframe';

import {
  createReactComponent, // React adapter; see React Integration
} from 'forgeframe/react';
```

## Component Options

Each `props` entry is either a Standard Schema or a `PropDefinition` object that wraps a schema with transport options (`sendToHost`, `deliverTo`, `queryParam`, `bodyParam`). At runtime an entry set to `undefined` is treated as omitted, so the prop is neither normalized nor sent; the types expect a schema for every entry, so declare an optional prop with an optional schema instead. Contexts and event names are plain strings (`'iframe'`, `'popup'`, `'rendered'`), typed as `ContextType` and `EventType`.

```typescript
interface ComponentOptions<P> {
  tag: string;
  url: string | ((props: P) => string);
  dimensions?: { width?: number | string; height?: number | string } | ((props: P) => { width?: number | string; height?: number | string });
  props?: PropsDefinition<P>;
  exports?: StandardSchemaV1;  // What the host exports; types instance.exports and is validated
  context?: 'iframe' | 'popup'; // Default context; render(container, context) overrides it
  containerTemplate?: (ctx: TemplateContext<P>) => HTMLElement | null;
  prerenderTemplate?: (ctx: TemplateContext<P>) => HTMLElement | null;
  popupPrerenderTemplate?: (ctx: TemplateContext<P>) => HTMLElement | null; // Loading content inside the popup window
  popupFeatures?: { left?: number; top?: number } | ((props: P) => { left?: number; top?: number }); // Where the popup opens; centered by default
  fadeDuration?: number;       // Length of each reveal fade in ms (default 50); 0 reveals at once
  hostOrigins?: OriginMatcher; // Consumer-side trusted host origins; required when url is a function
  peers?: 'same-origin' | OriginMatcher; // Opt in to peer discovery; a matcher also admits those host origins
  sandbox?: string | false;    // Iframe sandbox; omitted keeps the default, false writes none
  validate?: (opts: { props: P }) => void; // Consumer only, synchronous; throw to reject the props
  attributes?: IframeAttributes | ((props: P) => IframeAttributes); // never sandbox, name, src or srcdoc
  style?: IframeStyles | ((props: P) => IframeStyles);
  initTimeout?: number;        // Handshake bound in ms (default 10000); remote callbacks have no timeout
  cspNonce?: string;           // Nonce for the default spinner's <style>; never sent to the host
}
```

## Instance Methods

<!-- readme-check: skip -->
```typescript
const instance = MyComponent(props);

await instance.render(container, context?, { window }?) // Render into a container (required); window: a popup you opened
await instance.close()                       // Close and destroy
instance.focus()                             // Focus; synchronous
instance.resize({ width, height })           // Resize; synchronous, throws VALIDATION for a cross-origin popup
instance.show()                              // Show; synchronous
instance.hide()                              // Hide; synchronous
await instance.updateProps(newProps)         // Merge a patch; undefined resets a prop; queued while rendering

instance.uid                                 // Unique ID
instance.event                               // Subscribe with on() and once()
instance.exports                             // Host exports; only the host sets them, so do not assign it

MyComponent.instances                        // Frozen snapshot of live instances, in creation order
await closeAll()                             // Close every live instance of every component; AggregateError if any close fails
```

## Instance Lifecycle

- **Failed render.** A render that fails before the `render` event, on invalid props or options, a `validate` rejection, a URL that is invalid or outside `hostOrigins`, a missing or detached container, or a supplied `window` that is unusable or already closed, leaves the instance open, and so does `POPUP_BLOCKED`. Call `render()` again to retry. Any later failure closes the instance.
- **URL resolution.** Relative component URLs resolve against `document.baseURI`, including any `<base href>`. `render()` validates and pins the absolute URL before loading callbacks run and uses it for navigation and prop delivery checks, so changing the document base during a callback cannot redirect the initial request.
- **Closing during render.** Calling `close()` while `render()` is in flight cancels the render, removes its loading and host elements, and stops any iframe or popup that has not opened yet. The render promise rejects with a `CANCELLED` [`ForgeFrameError`](../../README.md#errors); when the host's `close()` or the user closing the popup ends the render instead, it rejects with `CLOSED`.
- **Lazy iframes.** With `attributes: { loading: 'lazy' }`, the browser requests the host page only when the iframe nears the viewport, so `render()` stays pending until the visitor scrolls there, and updates wait with it. `initTimeout` starts when the iframe comes into view or its page has loaded, whichever is first.
- **Prerendered pages.** Chromium can prerender your page before the visitor opens it, for example through speculation rules. It holds back cross-origin iframes until then, so `render()` stays pending and `initTimeout` starts when the visitor opens the page.
- **Paused pages.** A sleeping device, a suspended tab or an open `alert()` stops your page while the host loads. When `initTimeout` therefore ends more than a second late, the host gets one extension: the same time again, at most 5 seconds. After that `render()` rejects with `INIT_TIMEOUT`. In some browsers the host page runs on while your page shows a dialog. It waits 10 seconds for its props, so a dialog that stays open longer can still end in `INIT_TIMEOUT`.
- **Repeated close.** Repeated or reentrant `close()` calls wait for the same operation, including deregistration and the `closed` event; `close`, `closed` and cleanup run once. If a failed render already started destruction, `close()` waits for that teardown without emitting `close`.
- **Render time.** With the default styles, `render()` resolves and `rendered` fires after two 50 ms fades: the loading content fades out, then the iframe fades in. The host already has its props by then. Change the length with `fadeDuration`; `0` reveals the iframe at once.
- **Removing the iframe.** When the page removes a rendered iframe or an element around it, the instance closes one to two seconds later, as if you had called `close()`; a render still in progress rejects with `CANCELLED`. An iframe that returns to the document within a second stays connected. Call `close()` yourself to clean up at once. The React wrapper does so on unmount.
- **Leaving the page.** An open popup closes when the user leaves or reloads the consumer page; see [Popups](advanced.md#popup-windows).
- **Moving the iframe.** When the page moves a rendered iframe, or an element around it, to another parent, the browser loads the host page again. ForgeFrame reconnects to it as it does after a reload: the new host starts with the latest props, `instance.exports` is empty until it exports again, and state inside the old page is lost. Moving with `moveBefore()`, where the browser supports it, keeps the page and its state. A browser cannot repeat the POST of a component with `bodyParam` props, so moving its iframe ends the connection: the instance emits an `error` with code `CLOSED`, or `render()` rejects with it, and later `updateProps()` calls reject with it. Close that instance and render a new one.

## Iframe Styles and Loading

Numeric `style` values become pixels, except for unitless CSS properties and custom properties, which stay numbers. Custom property names are case-sensitive.

ForgeFrame wraps the iframe in a container of the same size, which clips what goes past it. A `boxShadow` on the iframe is therefore not visible, and a `border` needs `boxSizing: 'border-box'` so its right and bottom sides show. To give the widget a shadow, style the element you render it into, or return your own wrapper from [`containerTemplate`](templates.md).

While the host loads, ForgeFrame conceals the iframe; lazy iframes stay in layout so they can load. After initialization it restores configured `display`, `visibility`, `opacity`, and `transition` styles without its default fade overriding them. `show()` and `hide()` calls take precedence over configured visibility: `show()` restores a configured `display`, but clears one that would keep the iframe hidden, such as `none` or `contents`.
