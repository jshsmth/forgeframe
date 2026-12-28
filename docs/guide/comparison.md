---
name: guide/comparison
title: Comparing ForgeFrame with zoid and messaging libraries
desc: How ForgeFrame differs from zoid 11, zoid 10, and postMessage libraries, and when to choose each.
tags: []
sources: []
created: 2026-12-28T09:26:46Z
updated: 2026-12-28T09:26:46Z
---

# Comparing ForgeFrame with zoid and messaging libraries

Use this page to decide whether ForgeFrame fits your integration. It compares ForgeFrame 2.2.0 with the zoid releases available in December 2026.

## Two zoid release lines

zoid has two maintained packages, and they differ:

- **[`zoid`](https://www.npmjs.com/package/zoid) 11** comes from its original author. It is written in TypeScript, ships ES modules and a script-tag bundle, and has no Internet Explorer support or framework drivers.
- **[`@krakenjs/zoid`](https://www.npmjs.com/package/@krakenjs/zoid) 10** comes from PayPal's krakenjs organization. It includes React, Vue and Angular drivers and the Internet Explorer popup bridge.

## Feature comparison

| | ForgeFrame 2.2 | zoid 11 | zoid 10 |
|---|---|---|---|
| Iframes and popups | Yes | Yes | Yes |
| Embedder allowlist on the host page | Required; `'*'` is an explicit choice | Optional; any origin by default | Optional; any origin by default |
| Default iframe sandbox | Yes, configurable | No | No |
| Types | Inferred from prop schemas for both sides | Declared by hand as type parameters | No bundled TypeScript declarations |
| Prop validation | Full schemas, on the consumer and the host; accepts Zod, Valibot and other Standard Schema libraries | Basic type checks and a `validate` function | Basic type checks and a `validate` function |
| Validated host exports | Yes | No | No |
| Error codes | Yes, `ForgeFrameError.code` | No | No |
| React | Maintained wrapper, `forgeframe/react` | Write your own | Driver |
| Vue and Angular | Write your own | Write your own | Drivers |
| Automatic iframe resizing | [Recipe](host-api.md#sizing-the-iframe-to-its-content) with `ResizeObserver` | `autoResize` option | `autoResize` option |
| Loading content inside the popup window | No; it shows on the consumer page | Yes | Yes |
| Render into a window you already opened | No | `window` prop | `window` prop |
| Render into another frame | No | `renderTo()` | `renderTo()` |
| Closes when the page removes the iframe | No; call `close()` | Yes | Yes |
| Closes its popup when the consumer page navigates away | No | Yes | Yes |
| Back/forward cache events | No | Yes | Yes |
| Script-tag bundle | No; ES modules only | Yes | Yes |
| Runtime dependencies | None | Four, by the same author | Four, by the same organization |

Bundle size does not separate them. Minified and gzipped, all of ForgeFrame is about 27 kB and zoid 11 is about 26 kB. A host page that imports only `initHost` is about 13 kB.

## When to choose ForgeFrame

ForgeFrame fits when other sites embed your page and a mistake at the boundary is costly, such as in payments, sign-in, or account flows:

- You want the host page to refuse unlisted embedders, and to fail at startup if nobody configured the list.
- You want both sides to validate the same contract, and TypeScript to infer it.
- You want to branch on error codes, for example to fall back from a blocked popup to an iframe.

## When to choose something else

- **Choose zoid** if you need a script-tag bundle, `renderTo()`, a loading page inside the popup, or automatic cleanup when the consumer page changes. Choose `@krakenjs/zoid` 10 for Vue or Angular drivers or Internet Explorer.
- **Choose a messaging library** such as [Penpal](https://github.com/Aaronius/penpal) if you already create and manage the iframe or popup yourself and only need method calls between the two windows. ForgeFrame also renders, sizes, reveals and closes the window, and delivers and validates its props.
- **Use neither** if both sides are your own code on one origin. A normal component is faster and simpler than an iframe.

To move an existing integration, see [Migrating from zoid](migrating-from-zoid.md).
