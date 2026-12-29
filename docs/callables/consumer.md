---
name: callables/consumer
title: Consumer runtime callables
desc: Consumer runtime callables for rendering, props, peers, and transport with their IOSP classifications and boundary tests.
tags: []
sources: []
created: 2026-10-27T21:30:00Z
updated: 2026-12-29T09:00:48Z
---

# Consumer runtime callables

Classifications use the legend and evidence groups in the [callable reference index](_index.md). Update an entry when its callable changes, and run the suites its evidence names.

### [core/consumer.ts](../../packages/forgeframe/src/core/consumer.ts)

Lifecycle integrations keep their cancellation checkpoints. Render guards and destruction start are named state operations.

**Rendering.** Rendering places a props-queue hold after installing its render task, waits for earlier prop work before validation, pins the validated navigation URL before the `render` event (a URL that fails rejects without closing the instance), and releases the hold once the attempt settles, before it clears its render task, so updates requested meanwhile run in call order afterwards.

A second `render()` while one is in progress joins it when its container, context and supplied window match the recorded `renderArguments` (`assertSameRenderArguments`, **O**) and rejects `VALIDATION` otherwise. `performRender` receives its render task and resolves it before emitting `rendered`, so a listener's `close()` cannot reject a completed render.

**Render failures.** A `POPUP_BLOCKED` failure releases the attempt's render resources without destroying the instance, so it can render again. A failure before the `render` event, such as invalid props, a rejected URL or a missing container, rejects and leaves the instance open. Any later failure records `renderFailure` before destruction (a `close()` that interrupts the render records the cancellation it rejects `render()` with, so both name one error object), and `assertPropsUpdateActive` passes it as the `cause` of the `CLOSED` error held updates reject with.

**Updates.** Being unrendered or mid-render never rejects `updateProps`; a closed instance does. The update delivery origin comes from the pure `selectUpdateDeliveryOrigin`, and destruction asks the transport (`rejectPendingInit`) and the props pipeline (`abandonPending`) to clear their own state.

**Events and controls.** The lifecycle emits on a private `#emitter` field, which plain JavaScript cannot reach either; `event` is the frozen `on`/`once` facade from `createEventSubscriber`, and ForgeFrame never calls a prop by name. `render` fires once before the placeholder or frame exists and is followed by a cancellation check; `rendered` fires once after loading completes. `show`, `hide`, `focus` and `resize` change only this page and return `void` after their effects; `focus` and `resize` emit only when a frame is mounted or a popup is open.

The component `validate` runs through `ConsumerPropsPipeline.validateComponent`, which wraps its rejection as `VALIDATION`.

**Exports.** `onExport` hands a verified EXPORT to `acceptExports`, which validates it against the `exports` schema with `validateExports`, then replaces `exports` and emits `exports`; an invalid export emits the `VALIDATION` error and rethrows it, so the host's `export()` rejects with the same code and the previous exports stay; the catch, emit and rethrow are integration control flow. A reconnection clears `exports` without an event.

**Wiring.** Hook proxies wire the props, renderer, and transport runtimes; response construction and browser reads are local operations.

`buildWindowName` rechecks schema values before the host window is created, because dimension and URL functions and `render` listeners can mutate prop values after the previous check. For an iframe with static dimensions it is the only check between the `render` event and the first user code that reads the props. The payload it builds carries channel metadata only. No user code receives instance controls during construction, so construction has no deferred action queue.

Array admission before render and before an update commits passes the URL's origin and the consumer's own origin to the pure `createDeliveryTarget`, so a host on the consumer's origin counts as a possible same-origin recipient and arrays of `deliverTo: 'same-origin'` props it may receive are checked before anything is committed. Bootstrap uses the verified source origin the same way.

`ConsumerComponent.resize` selects the next action from the renderer's outcome: nothing for `"unmounted"`, a synchronous `VALIDATION` throw without notifying for `"denied"` (a cross-origin popup), and a `resize` event for `"resized"`; `resizeForHost` handles a host's RESIZE request: a popup host has already resized its own window, so it resizes only iframes; it emits `resize` when `hostResizeApplied` (**O**) says the request took effect: an iframe was resized, or the host is a popup that is still open (the transport's `isHostConnected()`); nothing is emitted when nothing is mounted or the popup has closed. The renderer names its outcomes once as `ResizeOutcome`.

A close requested by the host's `close()` or by the user closing the popup goes through `closeFromOutside`, so an interrupted render rejects with `CLOSED`; this page's own `close()`, its `pagehide` and its removal of the iframe produce `CANCELLED`.

`ConsumerComponent.close` cancels a render still in progress through `cancelActiveRender` (**O**: it records the cancellation as `renderFailure` before rejecting the render task, so held updates name the same error) and installs its shared completion before calling `performClose`, which sequences the `close` event and destruction; the installed completion is what marks the instance as closing.

`destroy` installs its own shared completion before `performDestroy` sequences resource teardown, cleanup, deregistration, the `closed` event, and disposal of the emitter, after which subscriptions are inert. Both pairs are lifecycle integrations. Reentrant callers, including close calls during failed-render destruction, join the pending completion without repeating the workflow or close events.

- **O:** `hostResizeApplied`, `ConsumerComponent.uid`, `ConsumerComponent.setupMessageHandlers.onReconnect`, `ConsumerComponent.assertRenderAllowed`, `ConsumerComponent.assertSameRenderArguments`, `ConsumerComponent.cancelActiveRender`, `ConsumerComponent.assertStableRenderedOrigin`, `ConsumerComponent.getVerifiedHostOrigin`, `ConsumerComponent.getOpenedHostOrigin`, `ConsumerComponent.getPeers`, `ConsumerComponent.normalizeOptions`, `ConsumerComponent.applyPropsUpdate.emitPropsUpdated`, `ConsumerComponent.setupMessageHandlers.onError`, `ConsumerComponent.createRenderCancellationError`, `ConsumerComponent.isRenderCancelled`.
- **I:** `ConsumerComponent.constructor`, `ConsumerComponent.constructor.close`, `ConsumerComponent.constructor.focus`, `ConsumerComponent.render`, `ConsumerComponent.performRender`, `ConsumerComponent.validateForRender`, `ConsumerComponent.close`, `ConsumerComponent.performClose`, `ConsumerComponent.focus`, `ConsumerComponent.resizeForHost`, `ConsumerComponent.show`, `ConsumerComponent.hide`, `ConsumerComponent.updateProps`, `ConsumerComponent.applyPropsUpdate`, `ConsumerComponent.applyPropsUpdate.assertActive`, `ConsumerComponent.applyPropsUpdate.resolveUrl`, `ConsumerComponent.applyPropsUpdate.resolveUrlOrigin`, `ConsumerComponent.applyPropsUpdate.assertStableRenderedOrigin`, `ConsumerComponent.applyPropsUpdate.validateTransportProps`, `ConsumerComponent.applyPropsUpdate.shouldSendPropsToHost`, `ConsumerComponent.applyPropsUpdate.sendPropsUpdateToHost`, `ConsumerComponent.resolveUrlOrigin`, `ConsumerComponent.prerender`, `ConsumerComponent.open`, `ConsumerComponent.open.assertActive`, `ConsumerComponent.open.buildUrl`, `ConsumerComponent.open.buildBodyParams`, `ConsumerComponent.open.buildWindowName`, `ConsumerComponent.open.onPopupClose`, `ConsumerComponent.open.onPageHide`, `ConsumerComponent.open.onIframeRemoved`, `ConsumerComponent.open.onPostFrameLost`, `ConsumerComponent.reportPostFrameLost`, `ConsumerComponent.open.registerCleanup`, `ConsumerComponent.buildUrl`, `ConsumerComponent.buildBodyParams`, `ConsumerComponent.buildWindowName`, `ConsumerComponent.waitForHost`, `ConsumerComponent.setupMessageHandlers`, `ConsumerComponent.setupMessageHandlers.onBootstrap`, `ConsumerComponent.setupMessageHandlers.onClose`, `ConsumerComponent.setupMessageHandlers.onResize`, `ConsumerComponent.setupMessageHandlers.onFocus`, `ConsumerComponent.setupMessageHandlers.onShow`, `ConsumerComponent.setupMessageHandlers.onHide`, `ConsumerComponent.setupMessageHandlers.onExport`, `ConsumerComponent.setupMessageHandlers.onGetPeers`, `ConsumerComponent.acceptExports`, `ConsumerComponent.teardownRenderResources`, `ConsumerComponent.destroy`, `ConsumerComponent.performDestroy`.
- **M:** `ConsumerComponent.assertRenderActive`, `ConsumerComponent.assertPropsUpdateActive`, `ConsumerComponent.beginDestroy`, `ConsumerComponent.closeFromOutside`, `ConsumerComponent.resolveUrl`, `ConsumerComponent.resolveDimensions`, `ConsumerComponent.resize`.
- **O callbacks:** `ConsumerComponent.constructor.callback(ConsumerRenderer getProps)`, `ConsumerComponent.performRender.callback(catch)`, `ConsumerComponent.waitForHost.callback(waitForHost)`.
- **I callbacks:** `ConsumerComponent.constructor.callback(ConsumerTransport)`, `ConsumerComponent.constructor.callback(ConsumerRenderer resolveDimensions)`, `ConsumerComponent.constructor.callback(register)`, `ConsumerComponent.prerender.callback(buildWindowName)`, `ConsumerComponent.prerender.callback(assertActive)`, `ConsumerComponent.open.callback(attachHostWindow)`, `ConsumerComponent.waitForHost.callback(trigger)`, `ConsumerComponent.reportPostFrameLost.callback(failHost)`, `ConsumerComponent.setupMessageHandlers.onBootstrap.callback(readCurrentProps)`.
- **Retained rationale —** `ConsumerComponent.assertRenderActive`: A cancellation guard, `teardownRenderResources()` and the throw stay together, so every one of its call sites releases render resources before reporting cancellation.
- **Retained rationale —** `ConsumerComponent.assertPropsUpdateActive`: One shared cancellation check guards the one throw, which names the recorded render failure as its `cause`.
- **Retained rationale —** `ConsumerComponent.closeFromOutside`: Recording that the host or the user closed the window and starting the shared close are one request; the guard keeps an earlier close's reason, and `createRenderCancellationError` reads the flag to choose `CLOSED` over `CANCELLED`.
- **Retained rationale —** `ConsumerComponent.beginDestroy`: Marking the instance destroyed and asking the transport to reject its pending handshake are one transition, so no caller can observe a destroyed instance with a live handshake.
- **Retained rationale —** `ConsumerComponent.resolveUrl`: When it reads the current props for a function `url` or a component with a `validate`, it rechecks schema values (`revalidateSchemaValues`); a static `url` without a `validate` skips this, because `validateForRender` has just checked them. It then calls a function `url` with the props or returns the static one; both choices read only options it owns.
- **Retained rationale —** `ConsumerComponent.resolveDimensions`: It rechecks schema values (`revalidateSchemaValues`) for a dimensions function or a popup, then calls a dimensions function with the props or returns the static value. Static dimensions of an iframe skip the recheck, because `buildWindowName` rechecks before any user code reads the props; a popup's templates run before its name is built.
- **Retained rationale —** `ConsumerComponent.resize`: It selects the next action from the renderer's outcome: nothing, one throw, or the `resize` event; each branch is one statement.

Evidence: [consumer](_index.md#evidence-consumer); typecheck.

### [core/consumer/events.ts](../../packages/forgeframe/src/core/consumer/events.ts)

The consumer event-name set is data built from `EVENT`. Describing an unknown name is one message policy: a removed v1 name (`prerender`, `prerendered`, `display`, `destroy`) names its replacement, and any other name lists the supported events.

- **O:** `describeUnknownConsumerEvent`.

Evidence: [consumer](_index.md#evidence-consumer), [component-events.test](../../packages/forgeframe/tests/unit/component-events.test.ts); typecheck.

### [core/consumer/prop-update.ts](../../packages/forgeframe/src/core/consumer/prop-update.ts)

The update policy operates on explicit snapshots and observed facts and constructs no runtime: the keys an update normalizes, the defined inputs to revalidate, and the origin an update is delivered to.

- **O:** `selectNormalizationKeys`, `definedInputKeys`, `selectUpdateDeliveryOrigin`.
- **O callbacks:** `definedInputKeys.callback(filter)`.

Evidence: [consumer](_index.md#evidence-consumer), [prop-update.test](../../packages/forgeframe/tests/unit/prop-update.test.ts); typecheck.

### [core/consumer/props-pipeline.ts](../../packages/forgeframe/src/core/consumer/props-pipeline.ts)

Candidate construction, validation, and commitment are separate steps. `buildCandidate` spreads the patch over the raw inputs, where a key set to `undefined` stays and counts as not supplied, and composes the key selection from `prop-update.ts` with normalization: it converts only the patched keys, lays the results over the current snapshot, then `validateSnapshot` rechecks the other supplied inputs and normalized outputs before the component `validate` runs. `updateProps` calls `recheckCandidate` after the component `validate` and after the origin check of a `url` function: it refuses a closed instance, then runs `validateSnapshot` over every key, because either function can change the props it receives.

`validateComponent` is the supplied-callback boundary for that option: its rejection becomes `VALIDATION` with the thrown value as `cause`, and a returned promise is refused through `observeAsyncResult`, for render and update alike. A construction-time schema failure is kept with an empty snapshot and rethrown at every trust boundary until an update normalizes every prop.

**Queue and render hold.** The pipeline owns the queue and the render hold: updates made before a host connects also install their entries before user code (schema transforms and the component `validate`) runs. `holdForRender` places one entry at the queue tail and returns the earlier work the render waits for plus a release step; reads the render owns (`readCurrentProps` during a hold) run inside it, ahead of held updates, and `appendOwnWork` counts the earlier work and each own read until they settle. `releaseRenderHold` lets held updates run after that work, and leaves the queue idle at once only when nothing is held or still running. `abandonPending` forgets the tail at teardown and releases the hold, so held updates settle and reject as closed.

Update admission checks deliverable array values after URL/origin policy and before snapshot commitment; render admission checks them before allocating resources. Arrays produced by custom encoders are checked at delivery, after commitment, where a transport failure does not roll back the committed snapshot. [consumer-props-queue.test](../../packages/forgeframe/tests/unit/consumer-props-queue.test.ts) covers the queue; [consumer-host-handshake.test](../../packages/forgeframe/tests/integration/consumer-host-handshake.test.ts), [body-param-bootstrap.test](../../packages/forgeframe/tests/integration/body-param-bootstrap.test.ts) and [props-sync.test](../../packages/forgeframe/tests/integration/props-sync.test.ts) cover the render hold.

- **O:** `ConsumerPropsPipeline.validateComponent`, `ConsumerPropsPipeline.commitCandidate`, `ConsumerPropsPipeline.appendOwnWork`, `ConsumerPropsPipeline.appendOwnWork.settle`, `ConsumerPropsPipeline.releaseRenderHold`, `ConsumerPropsPipeline.abandonPending`.
- **I:** `ConsumerPropsPipeline.constructor`, `ConsumerPropsPipeline.revalidateSchemaValues`, `ConsumerPropsPipeline.buildCandidate`, `ConsumerPropsPipeline.validateSnapshot`, `ConsumerPropsPipeline.updateProps`, `ConsumerPropsPipeline.recheckCandidate`, `ConsumerPropsPipeline.readCurrentProps`, `ConsumerPropsPipeline.readCurrentProps.readSnapshot`, `ConsumerPropsPipeline.holdForRender.release`, `ConsumerPropsPipeline.queuePropsUpdate`, `ConsumerPropsPipeline.trackPendingUpdate`.
- **M:** `ConsumerPropsPipeline.holdForRender`.
- **O callbacks:** `ConsumerPropsPipeline.holdForRender.callback(then)`, `ConsumerPropsPipeline.trackPendingUpdate.callback(then fulfilled)`, `ConsumerPropsPipeline.trackPendingUpdate.callback(then rejected)`, `ConsumerPropsPipeline.trackPendingUpdate.callback(finally)`.
- **I callbacks:** `ConsumerPropsPipeline.updateProps.callback(queuePropsUpdate)`.
- **Retained rationale —** `ConsumerPropsPipeline.holdForRender`: Building the hold record, installing it as the active hold and tracking its queue tail are one placement; each step reads what the previous one created, and a separate builder would only pass the half-built hold back.

Evidence: [consumer](_index.md#evidence-consumer); typecheck.

### [core/consumer/renderer.ts](../../packages/forgeframe/src/core/consumer/renderer.ts)

`openPopup` opens the window blank, lets `showPopupLoading` draw the default spinner or the `popupPrerenderTemplate` in its document, and then navigates it. Where `mustOpenPopupDirectly` says so (WebKit, except for POST), the window opens at the URL and is not navigated again. It also closes the instance on `pagehide`, while `openIframe` watches for the iframe's removal; both registrations end with the instance.

Prerender context construction, mounting, iframe/popup opening, POST submission, and teardown have named entrypoints.

`claimPopup` holds a popup that the page opened itself and records it in the module's `claimedPopups` set, so a second render is refused before its `render` event and never closes a window it does not own. The metadata in `window.name` covers it only from opening onwards. While the claim lasts, `destroy` closes it even when a render ends before using it. `openPopup` checks it again, because the user can close it meanwhile, then names it and follows the blank-window order in every engine. `render()` calls `releasePopup` once its attempt settles, so a window handed back by a retryable failure is no longer closed. `showPopupLoading` replaces what the page drew there, unless the template returns `null` or reuses it.

Container resolution rejects a detached container in iframe context, and iframe opening rechecks attachment, because a detached frame has no browsing context and a POST would open an untracked window. `resize` reports `denied` when the browser denies resizing a popup, and `focus` reports `false` when no iframe is mounted and no popup is open. Template contexts carry the `cspNonce` component option, never a prop. `completePrerender` swaps the iframe in, or removes popup loading content, after initialization while keeping the caller's mount and custom shells.

POST form work is one browser operation: methods are called through the created form's prototype from the mount document, and construction and submission share a cleanup guard, so named controls cannot mask append, submit, or removal. Resource acquisition and user callbacks have synchronous cancellation checkpoints. `watchPostFrame` reports once when a POST iframe loads in another window than it was opened in: the page moved it, and it has no `src` to load again.

Loading concealment and restoration are cohesive browser-style operations owned by the renderer. `concealLoadingFrame` captures CSS and conceals the frame: eager frames use `display: none` so custom loading templates gain no extra space, while lazy frames keep their layout and temporarily clear a configured inline `display: none` so navigation can start. Its local `capture` callback performs one style read.

After the loader fades, `restoreLoadingFrameStyles` restores the saved styles, and explicit visibility controls take precedence. The reveal predicate and its style-value callback are **O**: only unstyled frames whose current visibility request allows showing get the default reveal animation. The configured `display` is also kept for the iframe's lifetime, so every show passes it to `showIframe`, before, during or after loading. Once the frame is attached, `prerender` calls `ensureIframeBox` for shown and lazy frames, because a `var()` display can only be judged by its computed value. Teardown discards saved styles. Prerender applies a pending explicit show once the frame exists, so controls sent before creation behave like later ones.

- **O:** `ConsumerRenderer.constructor`, `ConsumerRenderer.releasePopup`, `ConsumerRenderer.resolveContainer`, `ConsumerRenderer.createTemplateContext`, `ConsumerRenderer.concealLoadingFrame`, `ConsumerRenderer.restoreLoadingFrameStyles`, `ConsumerRenderer.submitBodyForm`, `watchPostFrame`, `watchPostFrame.onLoad`.
- **I:** `ConsumerRenderer.claimPopup`, `ConsumerRenderer.prerender`, `ConsumerRenderer.createTemplateContext.close`, `ConsumerRenderer.createTemplateContext.focus`, `ConsumerRenderer.createIframeElement`, `ConsumerRenderer.open`, `ConsumerRenderer.openPopup`, `ConsumerRenderer.showPopupLoading`, `ConsumerRenderer.focus`, `ConsumerRenderer.resize`, `ConsumerRenderer.show`, `ConsumerRenderer.hide`, `ConsumerRenderer.destroy`.
- **M:** `ConsumerRenderer.watchHostLoading`, `ConsumerRenderer.mountPrerenderContent`, `ConsumerRenderer.openIframe`, `ConsumerRenderer.completePrerender`.
- **O callbacks:** `ConsumerRenderer.concealLoadingFrame.capture`, `ConsumerRenderer.openPopup.callback(registerCleanup)`, `ConsumerRenderer.completePrerender.callback(swapPrerenderContent)`, `ConsumerRenderer.completePrerender.callback(swapPrerenderContent).callback(every)`.
- **Retained rationale —** `ConsumerRenderer.mountPrerenderContent`: Ownership checks, DOM attachment and cancellation assertions must stay adjacent: cancellation can occur inside DOM/template actions. This short mounting adapter makes those boundaries visible.
- **Retained rationale —** `ConsumerRenderer.watchHostLoading`: An iframe delegates to `watchIframeLoading`; a popup has nothing to wait for, so it calls back at once.
- **Retained rationale —** `ConsumerRenderer.openIframe`: It guards that the prerendered iframe is still attached, then navigates it by POST (`submitBodyForm`, then `watchPostFrame`) or by `src`, and watches it for removal; the guard protects the one navigation it performs.
- **Retained rationale —** `ConsumerRenderer.completePrerender`: It branches on the context it owns: for an iframe it calls `swapPrerenderContent` and restores the loading styles; for a popup it removes the loading content and its owned container. Each branch is a short cleanup of renderer state.

Evidence: [render](_index.md#evidence-render); typecheck.

### [core/consumer/peers.ts](../../packages/forgeframe/src/core/consumer/peers.ts)

Peer discovery is opt-in on both sides. `assertPeersEnabled` refuses a request whose own component has no `peers` setting, with an error naming the tag and the option, so the host's `getPeerInstances()` rejects rather than reporting an empty list.

Index lookup supplies identities, and `observePeerCandidate` reads each instance's verified and opened host origins, its component's `peers` setting, and exports into a `PeerCandidate`. `selectPeerInstances` is pure policy over those candidates: it skips candidates without `peers`, then compares each peer's verified host origin (or, while its host loads, its opened origin, without exports) with the requester's supplied origin, or, for a `peers` matcher, matches the requester's origin against it. Admission is one-way: the listed component's matcher decides. Opaque origins never identify a peer, so an opaque requester selects nothing and a peer whose own host is opaque is never listed, even when a matcher matches.

`ConsumerPeerRequest.allTags` and `ConsumerPeerRequest.peers` are required; the transport supplies the requester's `peers` from its own options, never from the request.

- **O:** `assertPeersEnabled`, `observePeerCandidate`, `selectPeerInstances`.
- **I:** `getPeerInstances`.
- **O callbacks:** `getPeerInstances.callback(filter by tag)`.
- **I callbacks:** `getPeerInstances.callback(map to peer)`.

Evidence: [consumer](_index.md#evidence-consumer), [consumer-peers.test](../../packages/forgeframe/tests/unit/consumer-peers.test.ts); typecheck.

### [core/consumer/transport.ts](../../packages/forgeframe/src/core/consumer/transport.ts)

The constructor trusts `hostOrigins`, or else the static URL's origin, which it records in `staticUrlTrustedOrigin`. Window/origin observation and messenger rotation are integrations. A configured `hostOrigins` is the whole trust policy, so it is the initial matcher and `syncTrustedOriginForUrl` returns at once. Without one the URL is static, because `create()` requires `hostOrigins` for a function URL, and the trusted origin rotates only when a relative URL's document base changes between construction and render.

Bootstrap and INIT integrations keep explicit source and session admission and state-transition order. Control callbacks select the next protocol action, and their small response literals stay at the handler. Peer discovery sequences the index lookup and recursive serialization through a separate source-guarded relay bridge; its batch bookkeeping is cleared without retiring held snapshots, and reconnect and destroy clear relay identities.

`attachHostWindow` records opened host content and starts the messenger listener, so unrendered instances add no `message` listener. `attachHostWindow` records the opened origin together with the window, and `resetHostWindow` clears both, so the host-control guard matches `hostOrigins` or that opened origin.

`staticUrlTrustedOrigin` mirrors the messenger's trust: it is set only without `hostOrigins` and survives teardown, so a retried render on a moved document base untrusts the old origin. Prop updates go to `getHostOrigin()` (verified, else opened); a connected window always has one.

**Sessions.** `buildWindowName` always runs before host content exists, so INIT is accepted only for the current verified bootstrap session; the `window.name` payload carries channel metadata only. A bootstrap from a new host session asks the prop bridge to reject its pending calls to that window, which the replaced document can no longer answer, and the messenger to resolve its pending PROPS requests, because the bootstrap snapshot the new session reads already carries them. After a TEARDOWN, `canDeliverProps` is false until BOOTSTRAP or INIT resumes the session, so updates commit without being sent; the notice leaves a pending PROPS request alone, because the host may already have rejected it. [destroyed-host-updates.test](../../packages/forgeframe/tests/integration/destroyed-host-updates.test.ts) covers both.

**Moved iframes.** `followMovedFrame` reads the current window of the instance's own iframe, through the reader that `attachHostWindow` receives, and adopts it when the page's move replaced the old one. It ends the old window's session in the prop bridge and clears the verified origin and session. `isHostControlSource` calls it before refusing a message from another window, and `canDeliverProps` before choosing the target of an update. The window never comes from a message. `failHost` records a host that cannot come back, rejects a pending handshake or reports the error, and makes later updates reject. [moved-frame.spec](../../packages/forgeframe/tests/browser/moved-frame.spec.ts) covers both in real engines.

**Failed handshakes.** An ERROR marked `initFailed` during a pending handshake is recorded instead of reported, because the host can retry on the same page: a successful INIT clears the record, and a handshake timeout reports once as `INIT_TIMEOUT`, with the host's reason in its message and the host's coded error (rebuilt by `errorFromWire`) as `cause`. `errorFromWire` rebuilds every notice: only an initialization failure carries a code, so the host application's `reportError()` arrives as a plain `Error`. Outside a handshake it is reported at once.

A bootstrap snapshot that cannot be sent, such as one holding a `BigInt` (`serializePropsForHost` checks the encoded props), is different: the host cannot fix the consumer's props by retrying, so `readBootstrapSnapshot` fails the pending handshake at once with that error, leaving the host window's state alone, and the host's `ready` rejects with it too. Without a recorded reason, the timeout's guidance adds that consumer and host must run the same ForgeFrame major version, because a 1.x host refuses the protocol 3 payload without replying.

A peer append commits only after the response passes native JSON encoding. If final response encoding fails, only the new registrations are rolled back; held callbacks and capacity stay available for later discoveries.

- **O:** `ConsumerTransport.getHostOrigin`, `ConsumerTransport.isHostConnected`, `ConsumerTransport.resetHostWindow`, `ConsumerTransport.rejectPendingInit`.
- **M:** `ConsumerTransport.constructor`, `ConsumerTransport.canDeliverProps`, `ConsumerTransport.isHostControlSource`, `ConsumerTransport.followMovedFrame`, `ConsumerTransport.failHost`.
- **I:** `ConsumerTransport.attachHostWindow`, `ConsumerTransport.syncTrustedOriginForUrl`, `ConsumerTransport.serializePropsForHost`, `ConsumerTransport.readBootstrapSnapshot`, `ConsumerTransport.sendPropsUpdateToHost`, `ConsumerTransport.buildWindowName`, `ConsumerTransport.waitForHost`, `ConsumerTransport.setupMessageHandlers`, `ConsumerTransport.onHostControl`, `ConsumerTransport.destroy`.
- **Retained rationale —** `ConsumerTransport.constructor`: Choosing the first trusted origin is one conditional and one `??` over the options it wires into the messenger; a named selection would only hand the same two values back.
- **Retained rationale —** `ConsumerTransport.canDeliverProps`: One delivery predicate joins the window it owns with the bridge's record of whether that window's session ended; the bridge keeps that record, so a copy here could disagree with it.
- **Retained rationale —** `ConsumerTransport.isHostControlSource`: The one source guard refreshes the window it compares, so no caller can check a message against a window the iframe no longer has.
- **Retained rationale —** `ConsumerTransport.followMovedFrame`, `ConsumerTransport.failHost`: Each is one state transition of the host session; the bridge call and the report belong to that transition and must not be skipped.
- **O callbacks:** `ConsumerTransport.waitForHost.callback(promiseTimeout)`, `ConsumerTransport.sendPropsUpdateToHost.callback(send)`.
- **I callbacks:** `ConsumerTransport.constructor.callback(bridge source)`, `ConsumerTransport.constructor.callback(peerBridge source)`, `ConsumerTransport.setupMessageHandlers.callback(on BOOTSTRAP)`, `ConsumerTransport.setupMessageHandlers.callback(on INIT)`, `ConsumerTransport.setupMessageHandlers.callback(on CLOSE)`, `ConsumerTransport.setupMessageHandlers.callback(on TEARDOWN)`, `ConsumerTransport.setupMessageHandlers.callback(on RESIZE)`, `ConsumerTransport.setupMessageHandlers.callback(on FOCUS)`, `ConsumerTransport.setupMessageHandlers.callback(on SHOW)`, `ConsumerTransport.setupMessageHandlers.callback(on ERROR)`, `ConsumerTransport.setupMessageHandlers.callback(on HIDE)`, `ConsumerTransport.setupMessageHandlers.callback(on EXPORT)`, `ConsumerTransport.setupMessageHandlers.callback(on GET_PEERS)`, `ConsumerTransport.onHostControl.callback(on)`.

Evidence: [consumer](_index.md#evidence-consumer); typecheck.

**Contract only:** [core/consumer/types.ts](../../packages/forgeframe/src/core/consumer/types.ts). Evidence: [consumer](_index.md#evidence-consumer); typecheck.
