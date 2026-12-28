---
name: guide/templates
title: Templates
desc: Container and prerender templates for custom chrome and loading states.
tags: []
sources: []
created: 2026-11-16T03:15:22Z
updated: 2026-12-28T09:28:26Z
---

# Templates

Templates are optional component options that replace the default wrapper around an iframe and the placeholder shown while the host loads.

## Container Template

`containerTemplate` builds the element that wraps the iframe, such as a modal overlay. In a popup render, `frame` is `null` and the element stays on the consumer page.

```typescript
const ModalComponent = create({
  tag: 'modal',
  url: 'https://widgets.example.com/modal',
  dimensions: { width: 500, height: 400 },

  containerTemplate: ({ doc, frame, prerenderFrame, close }) => {
    const overlay = doc.createElement('div');
    Object.assign(overlay.style, {
      position: 'fixed',
      inset: '0',
      background: 'rgba(0,0,0,0.5)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: '1000',
    });
    overlay.onclick = (e) => { if (e.target === overlay) close(); };

    const modal = doc.createElement('div');
    Object.assign(modal.style, { background: 'white', borderRadius: '8px', overflow: 'hidden' });

    const closeBtn = doc.createElement('button');
    closeBtn.textContent = '×';
    closeBtn.onclick = () => close();
    modal.appendChild(closeBtn);

    const body = doc.createElement('div');
    if (prerenderFrame) body.appendChild(prerenderFrame);
    if (frame) body.appendChild(frame);
    modal.appendChild(body);

    overlay.appendChild(modal);
    return overlay;
  },
});
```

## Prerender Template

`prerenderTemplate` builds the placeholder shown while the host loads.

```typescript
const toCssSize = (value?: string | number) =>
  typeof value === 'number' ? `${value}px` : (value ?? '');

const MyComponent = create({
  tag: 'my-component',
  url: 'https://widgets.example.com/component',

  prerenderTemplate: ({ doc, dimensions }) => {
    const loader = doc.createElement('div');
    Object.assign(loader.style, {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: toCssSize(dimensions.width),
      height: toCssSize(dimensions.height),
      background: '#f5f5f5',
    });
    loader.textContent = 'Loading...';
    return loader;
  },
});
```

## Template Context

Both templates receive one context object, typed as `TemplateContext`:

| Field | Description |
|---|---|
| `uid`, `tag` | The instance's ID and the component's tag |
| `context` | `'iframe'` or `'popup'` |
| `dimensions` | The resolved component dimensions |
| `props` | The consumer's current props |
| `doc` | The consumer page's document; use it to create elements |
| `container` | The element passed to `render()` |
| `frame` | The iframe element, or `null` in a popup render |
| `prerenderFrame` | The element that `prerenderTemplate` returned. It is `null` in `prerenderTemplate` itself |
| `close()` | Closes the instance; returns a promise |
| `focus()` | Focuses the iframe or popup |
| `cspNonce` | The component's `cspNonce` option, for `<style>` or `<script>` elements that a template adds |

A template returns an element or `null`. Without a wrapper from `containerTemplate`, the content mounts directly in `container`. Without an element from `prerenderTemplate`, nothing shows while the host loads.
