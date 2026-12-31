---
name: guide/comparison
title: Comparing ForgeFrame with zoid and messaging libraries
desc: How ForgeFrame differs from zoid 11, zoid 10, and postMessage libraries, and when to choose each.
tags: []
sources: []
created: 2026-12-28T09:26:46Z
updated: 2026-12-31T11:00:23Z
---

# Comparing ForgeFrame with zoid and messaging libraries

Use this page to decide whether ForgeFrame fits your integration. It compares ForgeFrame with the zoid releases available in December 2026.

## Two zoid release lines

zoid has two maintained packages, and they differ:

- **[`zoid`](https://www.npmjs.com/package/zoid) 11** comes from its original author. It is written in TypeScript, ships ES modules and a script-tag bundle, and has no Internet Explorer support or framework drivers.
- **[`@krakenjs/zoid`](https://www.npmjs.com/package/@krakenjs/zoid) 10** comes from PayPal's krakenjs organization. It includes React, Vue and Angular drivers and the Internet Explorer popup bridge.

## Feature comparison

| | ForgeFrame | zoid 11 | zoid 10 |
|---|---|---|---|
| Iframes and popups | Yes | Yes | Yes |
| Embedder allowlist on the host page | Required; `'*'` is an explicit choice | Optional; any origin by default | Optional; any origin by default |
| Default iframe sandbox | Yes, configurable | No | No |
| Types | Inferred from prop schemas for both sides | Declared by hand as type parameters | No bundled TypeScript declarations |
| Prop validation | Full schemas, on the consumer and the host; accepts Zod, Valibot and other Standard Schema libraries | Basic type checks and a `validate` function | Basic type checks and a `validate` function |
| Validated host exports | Yes | No | No |
| Functions and `Date`s in callback arguments and results | Yes | Yes | Yes |
| Errors and regular expressions as values | [Yes](props.md#errors-and-regular-expressions), with schemas, from 3.0 | Yes | Yes |
| Promises as values | [Yes](props.md#promises), with schemas for their values, from 3.0 | Yes | Yes |
| Calls between widgets on one page | [`getPeerInstances()`](host-api.md#calls-between-widgets), opt-in, also between origins that you admit; functions and promises cross from 3.0 | `getSiblings()`, one origin only, always on | `getSiblings()`, one origin only, always on |
| Values that JSON would damage, such as a `Map` | [Rejected with an error](props.md#values-that-cannot-cross) that names the value | A `Map` arrives as `{}` | A `Map` arrives as `{}` |
| Error codes | Yes, `ForgeFrameError.code` | No | No |
| What the other site learns about an error you throw or send | [Message, name and code](../../README.md#errors) | Message, name, stack, `cause` and every field | Message, stack, `code` and `data` |
| React | Maintained wrapper, `forgeframe/react` | Write your own | Driver |
| Vue and Angular | Write your own | Write your own | Drivers |
| Automatic iframe resizing | [`autoResize`](host-api.md#sizing-the-iframe-to-its-content) in `initHost()`; the height, the width or both, of the page or one element (width and element from 3.0) | `autoResize` option | `autoResize` option |
| Popup position | [`popupFeatures`](advanced.md#popup-position), typed and checked, from 3.0 | `attributes.popup`, untyped | `attributes.popup`, untyped |
| Loading content inside the popup window | Yes | Yes | Yes |
| Events when loading content starts and is in place | [`prerender` and `prerendered`](../../README.md#4-handle-events), from 3.0 | Both, and `display` | Both, and `display` |
| Render into a window you already opened | [Yes](advanced.md#opening-the-popup-before-asynchronous-work), blank popups, from 2.5.0 | `window` prop | `window` prop |
| Render into another frame | No | `renderTo()` | `renderTo()` |
| The embedding page's window, for your own messages | [`host.getConsumerWindow()`](host-api.md#the-consumers-window), verified, from 3.0 | `xprops.getParent()` | `xprops.getParent()` |
| Closes when the page removes the iframe | Yes | Yes | Yes |
| Closes its popup when the consumer page navigates away | Yes | Yes | Yes |
| Back/forward cache events | [Yes](advanced.md#the-backforward-cache), on both sides, from 3.0 | Yes | Yes |
| Script-tag bundle | [Yes](script-tag.md), from 2.4.0 | Yes | Yes |
| Runtime dependencies | None | Four, by the same author | Four, by the same organization |

Minified and gzipped, all of ForgeFrame is about 35 kB and zoid 11 is about 24 kB from npm, or 27 kB as its script file. A page downloads only what it imports: a host page with `initHost` is about 19 kB, and a consumer page with `create` and `prop` is 26 to 29 kB, depending on how many prop types it uses. esbuild keeps all prop types.

## When to choose ForgeFrame

ForgeFrame fits when other sites embed your page and a mistake at the boundary is costly, such as in payments, sign-in, or account flows:

- You want the host page to refuse unlisted embedders, and to fail at startup if nobody configured the list.
- You want both sides to validate the same contract, and TypeScript to infer it.
- You want to branch on error codes, for example to fall back from a blocked popup to an iframe.

## When to choose something else

- **Choose zoid** if you need `renderTo()`. Choose `@krakenjs/zoid` 10 for Vue or Angular drivers or Internet Explorer.
- **Choose a messaging library** such as [Penpal](https://github.com/Aaronius/penpal) if you already create and manage the iframe or popup yourself and only need method calls between the two windows. ForgeFrame also renders, sizes, reveals and closes the window, and delivers and validates its props.
- **Use neither** if both sides are your own code on one origin. A normal component is faster and simpler than an iframe.

To move an existing integration, see [Migrating from zoid](migrating-from-zoid.md).
