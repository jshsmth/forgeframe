---
name: callables/render
title: Render callables
desc: Iframe, popup, and template rendering callables with their IOSP classifications and boundary tests.
tags: []
sources: []
created: 2026-10-27T21:30:00Z
updated: 2026-12-29T08:15:48Z
---

# Render callables

Classifications use the legend and evidence groups in the [callable reference index](_index.md). Update an entry when its callable changes, and run the suites its evidence names.

### [render/iframe-configuration.ts](../../packages/forgeframe/src/render/iframe-configuration.ts)

CSS key/value encoding, boolean HTML-attribute representation, attribute-name policy and the sandbox decision use only supplied data. Custom property names keep their case, unitless numeric styles stay numbers, and other numeric values become pixels. `assertIframeAttributeNames` folds names as HTML does (a non-object, such as an `attributes` function before it runs, has none to check): `name`, `src` and `srcdoc` are managed by ForgeFrame, and `sandbox` must use the component option; `create()` checks static `attributes`, and the element factory checks computed ones before an element exists. `assertSandboxOption` accepts omission, `false`, or a token string that contains `allow-scripts` and `allow-same-origin` (ASCII-whitespace split, case-insensitive). `resolveIframeSandbox` maps the option to the default tokens, the given string, or `null` for no attribute.

- **O:** `encodeIframeStyle`, `encodeIframeAttribute`, `assertIframeAttributeNames`, `assertSandboxOption`, `resolveIframeSandbox`.

Evidence: [render](_index.md#evidence-render), [iframe-configuration.test](../../packages/forgeframe/tests/unit/iframe-configuration.test.ts); typecheck.

### [render/iframe.ts](../../packages/forgeframe/src/render/iframe.ts)

Attribute names are checked before element creation. Dimensions use the shared `applyDimensions` from `render/templates.ts`. Style and attribute decisions use supplied data; applying them keeps write order, and a `style` attribute is appended to the inline styles, so dimensions it does not set remain. The element factory writes the sandbox it is given, as `resolveIframeSandbox` decided it, or none for `null`; it makes no sandbox decision itself. `showIframe` writes the configured `display`, then `ensureIframeBox` clears an inline value that leaves the frame without a box: `none`, `contents`, or one that computes to `none`. It keeps a value when a stylesheet is what hides the frame.

`watchIframeRemoval` polls once a second while the frame is attached and ten times a second while it is detached, so a short reinsertion restarts the wait. The wait is elapsed time, because background tabs slow the timers.

`watchIframeLoading` owns one `IntersectionObserver` and one `load` listener, and only for a lazy iframe with a `src`. It releases both before it reports. Coming into view covers a page that never answers; `load` covers a page the browser requested early, below the fold.

- **O:** `destroyIframe`, `watchIframeRemoval`, `watchIframeRemoval.check`, `watchIframeLoading`, `watchIframeLoading.report`, `watchIframeLoading.onLoad`, `watchIframeLoading.stop`, `ensureIframeBox`, `hideIframe`, `focusIframe`, `applySandbox`.
- **I:** `createIframeElement`, `showIframe`, `applyStyles`, `applyAttributes`.

Evidence: [render](_index.md#evidence-render); typecheck.

### [render/popup-layout.ts](../../packages/forgeframe/src/render/popup-layout.ts)

Geometry, window features, and capped polling-delay growth use explicit screen and dimension data.

- **O:** `buildPopupFeatures`, `nextPopupPollInterval`.

Evidence: [render](_index.md#evidence-render), [popup-layout.test](../../packages/forgeframe/tests/unit/popup-layout.test.ts); typecheck.

### [render/popup.ts](../../packages/forgeframe/src/render/popup.ts)

Opening coordinates geometry with the browser action; a `null` window and the module-private `isPopupBlocked` heuristics both make it throw a `POPUP_BLOCKED` `ForgeFrameError`, and a window that only looked blocked is closed first, so it is never left open and untracked. `resizePopup` adds the window frame to the requested content size and reports `false` when the browser denies access to another origin's window. `watchPopupClose` owns one poll timer and one `focus` listener on the opener window. A browser can focus the opener as the popup closes, which reports the close before the next poll; polling keeps its own pace, because that event is not guaranteed. The timer and listener are released before the supplied callback runs, so a close is reported once, and the returned cancellation closure releases both.

`requireBlankPopup` admits a popup that the page opened itself: `null` is `POPUP_BLOCKED`, a closed window is `CLOSED`, and one that is not blank, has another opener or already carries component metadata is `VALIDATION`.

`readBlankPopupDocument` returns `null` when the browser denies access, and `navigatePopup` assigns `location.href`, because WebKit sends no referrer after `location.replace()`. `closePopup` stops a navigation that has just started before it closes the window, because WebKit can otherwise ignore the close.

- **O:** `isBlankWindow`, `stopPopupNavigation`, `focusPopup`, `isPopupBlocked`, `mustOpenPopupDirectly`, `readBlankPopupDocument`, `navigatePopup`, `watchPopupClose`, `watchPopupClose.stop`, `resizePopup`.
- **I:** `openPopup`, `requireBlankPopup`, `closePopup`.
- **M:** `watchPopupClose.poll`, `watchPopupClose.reportIfClosed`.
- **Retained rationale —** `watchPopupClose.poll`: One poll either reports the close (`reportIfClosed`) or schedules the next poll at the interval `nextPopupPollInterval` gives; both act on the one timer.
- **Retained rationale —** `watchPopupClose.reportIfClosed`: The poll and the `focus` listener share this check (`isWindowClosed`), which stops watching before it reports.
- **O callbacks:** `watchPopupClose.callback(returned)`.

Evidence: [render](_index.md#evidence-render); typecheck.

### [render/templates.ts](../../packages/forgeframe/src/render/templates.ts)

DOM creation, style insertion, fade scheduling, and dimension writes are cohesive browser operations. `fadeIn` applies the starting opacity with transitions off and forces a reflow before it sets the transition, so an element that already has layout, such as a lazy iframe, fades in too. Swap coordinates the module-private fade operations and checks the caller's visibility request after the loading content fades. Content that `show()` already revealed keeps its opacity, because a fade would make it blink; swap still waits for the same duration. The spinner's keyframes go into the document's head once, or into the loader itself when the container is in a shadow root, because Chromium and Firefox do not look them up from there. The caller supplies the fade length: the component's `fadeDuration`, which defaults to `FADE_DURATION_MS` in `render/fade-duration.ts`, a constant-only module that the test setup sets to zero.

**Contract only:** [render/fade-duration.ts](../../packages/forgeframe/src/render/fade-duration.ts).

- **O:** `createSpinnerKeyframes`, `ensureSpinnerKeyframes`, `defaultContainerTemplate`, `defaultPrerenderTemplate`, `fadeIn`, `fadeOut`, `waitForFade`.
- **I:** `swapPrerenderContent`.
- **M:** `applyDimensions`.
- **O callbacks:** `fadeIn.callback(Promise)`, `fadeOut.callback(Promise)`, `waitForFade.callback(Promise)`.
- **Retained rationale —** `applyDimensions`: Keep the two dimension guards beside their style writes; the shared dimension conversion is already isolated.

Evidence: [render](_index.md#evidence-render); typecheck.
