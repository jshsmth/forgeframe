---
name: guide/react
title: React Integration
desc: React wrapper props, the instanceRef handle, prop syncing, server rendering, Server Components, and Preact.
tags: []
sources: []
created: 2026-11-16T03:15:22Z
updated: 2026-12-30T06:55:27Z
---

# React Integration

The [README's React section](../../README.md#react-integration-optional) covers installing `forgeframe/react` and a basic `createReactComponent` example. This page is the reference for the wrapper it returns.

## React Props

The React component accepts your component props alongside these wrapper props:

| Prop | Type | Description |
|------|------|-------------|
| `onRendered` | `() => void` | Called once the instance has rendered, right after `instanceRef` receives it |
| `onError` | `(err: Error) => void` | The instance's `error` event, plus construction, render, and prop-sync failures. Library failures are [`ForgeFrameError`s](../../README.md#errors); branch on `err.code`, such as `POPUP_BLOCKED`. Without it, each error is logged with `console.error` |
| `onClose` | `() => void` | The instance's `close` event: the host or the user closed it, the user left the page while its popup was open, the page removed the iframe, `instanceRef.current.close()` was called, or the wrapper unmounted or changed `context`. In development, StrictMode mounts, unmounts and mounts again at once; that does not call it. A wrapper that your code unmounts right after it mounted does call it, just after the unmount. Later replays of effects, such as after a Suspense fallback or Fast Refresh, close the instance and do call it |
| `context` | `'iframe' \| 'popup'` | Render mode; changing it closes the instance and renders a new one |
| `instanceRef` | `React.Ref<ReactInstance<Exports>>` | Receives the rendered instance, and `null` when it closes, the wrapper unmounts, `context` changes, or rendering fails. Accepts a ref object or a callback ref |
| `className` | `string` | Container CSS class |
| `style` | `React.CSSProperties` | Container inline styles. The container is an `inline-block`, so it takes its width from the iframe. For a component whose `dimensions.width` is a percentage, pass `style={{ width: '100%' }}`; otherwise the iframe is only 300px wide |
| `ref` | `React.Ref<HTMLDivElement>` | Access the wrapper's container element. It is attached during React's commit, so a parent's `useLayoutEffect` can read it, and React 19 callback-ref cleanups run on unmount |

The handle `instanceRef` receives (`ReactInstance<Exports>`) has the instance's `uid`, `exports`, `event` (`on` and `once`, including the `exports` event), `resize()`, `focus()`, `show()`, `hide()` and `close()`. It has no `render()` or `updateProps()`: the wrapper renders the instance and sends prop changes itself. It is set only after `render()` resolves, so every method works on it; while the frame loads it is `null`.

Pass only these props and the ones the component declares. Anything else, including `children`, `data-*` and `aria-*`, fails the render and reaches `onError` as `VALIDATION`. Put such attributes on an element around the wrapper.

These names are reserved: `createReactComponent` throws a `VALIDATION` error for a component that declares a prop named `onRendered`, `onError`, `onClose`, `context`, `instanceRef`, `className`, `style`, `ref` or `key` (React keeps `ref` and `key` for itself). Give such a prop another name, such as `onHostClose`. The list does not grow in 3.x: if a minor release adds a wrapper prop, a component that already declares that name keeps its own.

### Prop changes

- **Removing a prop** from your JSX resets it exactly as `updateProps({ key: undefined })` does. Passing `undefined` counts as leaving the prop out, so `theme={dark ? 'dark' : undefined}` sends no update when it switches between the two.
- **Props are compared by identity.** An inline function, object or array is a new value on every render, so each parent re-render validates all the component props and sends them to the host. This is cheap for small props. With large props or many frames, keep the values stable with `useCallback`, `useMemo` or a constant outside the component. Wrapper props such as `onRendered` and `style` are never sent.
- **While the frame is loading,** committed changes are held and reach the host in order once it has started.
- **If an update fails,** `onError` receives the error, or the console does when `onError` is omitted. Nothing is shown in the page. The wrapper retries the same props once, on a later commit; if that fails too, it sends nothing more until a prop changes.
- **After the instance closes,** prop changes are not sent until a new instance renders (change `context` or the React `key`).

### Failures and recovery

Construction and render failures go to `onError` and are shown inside the wrapper. Sibling React content is unaffected, and the container ref stays attached. To recover, change `context`, which creates a fresh instance, or change the wrapper's React `key` to remount it.

The default message is `error.message` in red, which is written for developers. Pass `renderError` to show your users something else:

```tsx
const LoginReact = createReactComponent(LoginForm, {
  renderError: () => <p role="alert">Sign-in is unavailable. Please try again.</p>,
});
```

`renderError` receives the error and returns any React node; return `null` to show nothing. It replaces only the message: `onError` still receives the error. React calls it while rendering, so do not report errors from it. Prop-update failures show nothing, with or without it.

While developing with hot reload, reload the page when a component definition changes; see [Hot reload](advanced.md#hot-reload).

## Server rendering, React Server Components and Preact

- **Server rendering:** importing `forgeframe/react` has no side effects. On the server the wrapper renders only its container `div`; effects do not run, so no instance is created until the client hydrates.
- **React Server Components:** the wrapper uses hooks, so render it inside a client component (a file with `"use client"`).
- **Preact:** alias `react` to `preact/compat` in your bundler (for example `resolve.alias: { react: 'preact/compat' }` in Vite).
