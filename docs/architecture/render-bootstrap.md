---
name: architecture/render-bootstrap
title: Render and verified bootstrap
desc: The render sequence, verified host bootstrap, loading, and visibility.
tags: []
sources: []
created: 2026-10-01T01:55:30Z
updated: 2026-12-30T09:08:27Z
---

# Render and verified bootstrap

## Sequence

1. **Create.** `create()` validates the declaration and registers a factory. Calling the factory constructs and tracks a consumer instance. Defining a component never starts a host, even in a window opened for its tag.
2. **Prepare.** `render()` installs its render task before user callbacks can re-enter, and places one render hold at the tail of the props queue. `performRender()` then:
   - waits for earlier prop work and rechecks cancellation;
   - runs schema validation, then the component `validate`;
   - resolves the URL against `document.baseURI`, checks its origin, and pins it;
   - resolves the container and emits `render`.
3. **Check cancellation.** This happens right after `render`, before any placeholder, iframe, or popup exists, so a listener that calls `close()` leaves nothing to tear down. Resource creation and user templates also check it before advancing.
   `prerender` follows once the render is still active, before any template. An iframe and its loading content are attached in one synchronous step, and `prerendered` follows it.
4. **Open.** The renderer creates an iframe or opens a popup. The popup opens blank, shows its loading content, emits `prerendered`, and then loads the pinned URL. A listener that closes the instance therefore stops the page request. In WebKit it opens at the URL, and the content is drawn in the blank document shown until the first response: WebKit disconnects a popup that navigates away from a blank page when the consumer sends `Cross-Origin-Opener-Policy: same-origin-allow-popups`. Chromium does not paint content drawn that way, so neither order suits every engine. A popup that the page opened and passed to `render()` is already blank, so it is named, drawn in and navigated in every engine, as a POST popup is. `window.name` carries the channel metadata.
5. **Bootstrap.** Each new host document creates a session and requests the current props with BOOTSTRAP. The consumer checks that the request comes from the opened window at an admitted origin, filters the props for that origin, serializes the current callbacks, and clears remote exports from an earlier session.
6. **Initialize.** The host validates the props, resolves `ready` to the live props object, and sends INIT with its session. With `autoInit: false`, INIT waits for `host.init()`. Reading props never sends INIT.
7. **Complete.** The consumer accepts the matching session, completes loading, and resolves `render()` before the single `rendered` event, so a listener can close the instance without failing the render.

ForgeFrame never calls props by name. Instances have no built-in props, and only declared props are normalized and sent.

## Updates and calls during a render

- Updates requested during the attempt wait behind the hold and run in call order once it settles. After success, they reach the host as PROPS after its INIT. After teardown, they reject as closed, with the render's failure as `cause`. After a retryable failure, they apply locally.
- A second `render()` during the attempt joins it when the arguments are the same, and rejects with `VALIDATION` when they differ.
- Bootstrap reads run inside the hold, ahead of held updates. Outside a render, bootstrap waits behind pending prop work.
- The consumer accepts host controls from the opened window before INIT, so a host with `autoInit: false` can hide or resize itself first.

## Failures

- **Retryable.** A URL, configuration, or validation error before the `render` event rejects and leaves the instance open. So does a blocked popup (`POPUP_BLOCKED`), after its resources are released. Only a missing or closed window counts as blocked: WebKit reports a new window as 0x0 until it is on screen. A popup passed to `render()` is claimed before validation: teardown closes it, and a retryable failure gives it back open. A later failure closes the instance.
- **Host schemas reject the props.** The host sends the verified consumer an ERROR marked `initFailed`, with the error's code. The host's `error` event and `ready` receive the same `ForgeFrameError`; a failure that is not one, such as a throwing schema, is wrapped as `VALIDATION`. The consumer records the reason and keeps waiting, because the host can retry on the same page. A successful retry reports nothing. A timeout reports once, as `INIT_TIMEOUT`, with the host's reason in its message and the host's coded error as `cause`.
- **Consumer props cannot be sent.** When the first-render props cannot be encoded, such as a cycle, the consumer rejects the pending handshake at once, because a host that retries would read the same props.
- **Other failed starts.** A failed BOOTSTRAP request, an invalid response, or a failed INIT delivery is reported on the host `error` event as a `ForgeFrameError` with the failure's code, and the failure as `cause`.
- **Timeout start.** `initTimeout` runs from the moment the host page is requested. A lazy iframe is an exception, because the browser puts its request off without saying so: the timeout starts when the iframe comes into view or its page has loaded, whichever is first. On a page Chromium prerenders, which holds back cross-origin iframes, the same wait starts at `prerenderingchange`, for eager iframes too. Until then the render stays pending and holds updates.
- **Unanswered requests.** `handshake-failure.ts` turns an unanswered BOOTSTRAP or INIT into `INIT_TIMEOUT`.

## URL and navigation

- **Origin check.** `create()` requires `hostOrigins` for a function `url`, and the resolved origin is checked against it before any resource exists. A URL that fails rejects with `ORIGIN_REJECTED` or `VALIDATION`. A static `url` without `hostOrigins` trusts its own origin, resolved again against the document base at render.
- **One destination.** Origin checks and query/POST delivery use the pinned URL, even if a template, event listener, or converter changes the document base.
- **Query.** Query props are appended before any fragment, without rewriting the existing query.
- **POST.** A hidden form performs the navigation. Its methods are called through the mount document's form prototype, so a named field cannot shadow submission, append, or cleanup.
- **Attached container.** An iframe render rejects a detached container before creating resources, and checks again before navigation. Otherwise a `bodyParam` POST could open an untracked top-level window.
- **Popups** open synchronously within the opening workflow.

## Moved iframes

A browser discards an iframe's window when the iframe leaves the document, and gives it a new one when it is inserted again. The new window loads the iframe's `src`, and its host sends BOOTSTRAP. An ordinary reload keeps the window, so only a move changes the identity that host messages are checked against.

- **Following.** Before it refuses a message or chooses where an update goes, the consumer transport reads `contentWindow` from the iframe element this instance created. If that window changed, it becomes the host window. The message's own source is never adopted, so the source and origin checks stay the same. The new window's origin is unverified, and its session unknown, until its BOOTSTRAP is accepted.
- **POST.** An iframe opened by POST has no `src`, so its new window stays blank, and repeating the POST could repeat its effects. The renderer sees such an iframe load in another window. The transport then rejects a pending handshake with `CLOSED`, or reports it on `error`, and later updates reject with the same error.
- **`moveBefore()`** keeps the window, so nothing changes.

## Host start

`initHost()` checks in this order:

1. Its arguments (`init-host-arguments.ts`).
2. Browser globals: without them, it returns null.
3. The active host: it throws while there is one.
4. The channel metadata in `window.name`: it returns null when it is missing or malformed, and throws for another protocol.
5. The payload's tag, in the component form: it throws when the tag differs.
6. The consumer window: it returns null without a parent or opener.
7. The consumer origin, against `consumerOrigins`, before it sends BOOTSTRAP.

It never consults the registry for another definition, and nothing reconfigures a running host. After the bootstrap response, the allowlist is checked again as defence in depth.

- **Channel metadata.** Protocol 4 `window.name` carries the consumer uid, tag, protocol, context, and claimed consumer origin. The host never rewrites it, so reloads and navigations keep the identity needed to reconnect.
- **Other protocols.** A payload from another protocol throws a `VERSION_MISMATCH` upgrade error before any host state exists and before anything is sent to that unverified consumer. The error names the consumer's ForgeFrame version. In a window without a parent or opener there is no consumer to upgrade, so `initHost()` returns null.
- **Consumer origin.** The host uses the consumer's origin when it can read it directly. Otherwise it uses the claimed one, which must be an exact HTTP(S) origin that passes the allowlist.
- **Bootstrap response.** The consumer answers with `{ props, version, features }`. The host requires `props`, reads the other two as its [release](messages.md#versions-and-features), and ignores fields it does not know.
- **Nested components.** These need no wire support. A host imports a child component and renders it as a consumer, and the child page starts its own host with the parent host's origin in `consumerOrigins`.

## Retry and teardown

- A host is active from construction until it is destroyed or its start fails. A rejected `ready` releases it before the caller's rejection handlers run, so `initHost()` can start again on the same page. Each attempt rereads `window.name`. A tag mismatch or a disallowed origin leaves no active host.
- Destruction releases the active host first, then destroys the transport, events, and props runtime. It is idempotent, and destroying a stale host never affects a newer one.
- `ready` rejects when a bootstrap observer destroys the host.

## Exports

- **On the host.** A host started from the component checks each `export()` against the component's `exports` schema before queueing it, so an invalid export rejects without being sent. The tag-agnostic host has no exports schema and sends unchecked.
- **On the consumer.** The consumer validates a verified EXPORT with the same schema, then replaces `instance.exports` and emits `exports`. An invalid export keeps the previous exports, emits a `VALIDATION` error, and rejects the host's `export()` with the same code.
- **Validation only.** Exports are kept as received, and a schema that changes the value rejects it.
- **Callbacks.** After a `VALIDATION` rejection, the host releases that export's new callbacks. After other delivery failures it keeps both batches, because the consumer may have stored the export.

## Loading and visibility

The renderer stores explicit iframe visibility separately from loading concealment.

- **Eager frames** use `display: none` while loading, so a custom template does not reserve space for both the iframe and the placeholder. The host therefore has no layout when `ready` resolves, and a height it measures then is wrong; so [`autoResize`](../guide/host-api.md#sizing-the-iframe-to-its-content) and the guide's observer skip a window without a width. Giving the frame layout before `ready` was measured and rejected: the host cannot get `ready` until its whole page is laid out, and in Chromium a same-origin host then takes focus from the consumer page, even when the iframe is `inert`.
- **Followed content.** The host measures and the consumer fits: a RESIZE from `autoResize` is marked `content: true`, and the consumer adds the iframe's own border and padding, which the host cannot see. A followed width also gets `max-width: 100%`, so that the container, and not the content, has the last word.
- **Lazy frames** use hidden visibility and keep their layout. An inline `display` that gives no box is cleared temporarily, so navigation can begin.
- **Reveal.** After the placeholder fades out and is removed, prerender completion checks the current visibility, so a hide acknowledged during initialization stays in force. The iframe then fades in, whether it is eager or lazy. An iframe that `show()` revealed during loading stays opaque instead, and `render()` still resolves after the same delay. The renderer then restores the configured display, visibility, opacity, and transition with their CSS priorities.
- **Styled frames.** When the caller configures any of those four styles, the default reveal animation is skipped, so it never overrides them.
- **Show and hide.** Explicit controls take precedence over configured visibility. A show restores the configured `display` and its priority, whether it is requested before, during, or after loading. It clears the inline value when the configured one gives the iframe no box: `none`, `contents`, or a `var()` that resolves to either.
- **Popups.** Completion removes loading content and the default wrapper, and restores the original mount. Custom container shells stay until teardown.

## Focus and resizing

The consumer's `show()`, `hide()`, `focus()`, and `resize()` change only this page and return `void` after their effects. `focus()` and `resize()` emit nothing when nothing is mounted.

Browsers do not let a page resize another origin's window:

- `instance.resize()` throws `VALIDATION` synchronously for a cross-origin popup, without emitting `resize`.
- `host.resize()` in a popup resizes its own window, then sends RESIZE. For host requests, the consumer resizes only iframes.
- The consumer emits `resize` for a host request that took effect: a mounted iframe was resized, or the popup host is still open.

## Sandbox, attributes, and dimensions

- **Sandbox.** `resolveIframeSandbox` decides it from the `sandbox` option. Omitted gives `allow-scripts allow-same-origin allow-forms allow-popups`; a string is written as given, and `create()` requires `allow-scripts` and `allow-same-origin` in it; `false` writes none. Popups are never sandboxed.
- **Attributes.** `attributes` cannot set `sandbox`, `name`, `src`, or `srcdoc`, in any letter case. `create()` checks static attributes, and the element factory checks computed ones before an element exists.
- **CSS.** Encoding keeps case-sensitive custom property names and unitless numeric values. Other numeric styles are pixels.
- **Popup dimensions** mean the content area. Numbers, numeric strings, and `px` strings are pixels. Other units fall back to 500 pixels when opening, or to the current content size when resizing.
- **Iframe dimensions** pass CSS units through. A percentage is a share of the element passed to `render()`. The default container takes it, and the iframe and default loader inside get `100%`, so that the share counts once. With a `containerTemplate`, the iframe keeps the percentage. An iframe that the page moves out of the default container fills its new parent until the next resize, which applies the percentage again.
