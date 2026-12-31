---
name: architecture/messages
title: Messages and remote callbacks
desc: Message admission, request handling, and the function bridge's identity, capacity, and codec rules.
tags: []
sources: []
created: 2026-10-01T01:55:30Z
updated: 2026-12-31T05:18:51Z
---

# Messages and remote callbacks

## Admission

A messenger drops self-sent and untrusted messages before decoding them. Every instance on a page listens on the same window, so it also drops, unparsed, a message whose text does not contain its channel UID as JSON encodes it. That check only saves work, because a payload can contain the UID too: after parsing, the messenger still compares the envelope's channel identity exactly and checks that the event has a usable source. A response must also come from the pending request's target window and expected origin. Request handlers receive source metadata verified by the browser, not the metadata claimed in the envelope.

## Requests and responses

- **Encoding.** Every outgoing message is JSON-encoded through `stringifyForWire`, so a value that JSON cannot encode rejects as `VALIDATION` with the encoder's error as `cause`. A request is encoded before it becomes pending, and it signals the delivery attempt immediately before posting.
- **Unknown requests.** A request without a handler is answered with `VERSION_MISMATCH` and this window's version, so a newer peer fails fast instead of at its timeout.
- **Failed responses.** When a result cannot be encoded, the requester gets a `VALIDATION` error response. Unknown thrown values are normalized without letting their conversion to text throw, so a callback error always reaches the caller.
- **Error codes.** An error response carries the code of an error ForgeFrame raised, and the receiver rebuilds a `ForgeFrameError` with it. The code can be one that only a later 3.x release knows. A remote callback's own failure is sent without that code, even when it is a `ForgeFrameError`, so callers receive a plain `Error`.
- **Error details.** An application's failure carries `cause: { name, code }` beside its message, as does `host.reportError()`. The two codes are separate fields, so an application's `"CLOSED"` never looks like one of ForgeFrame's. Nothing else is sent, because a stack or an extra field can expose the other company's internals. A field that throws when read counts as absent, and the receiver ignores a malformed `cause` but keeps the message.
- **Relayed calls.** A function that the bridge created can cross again, such as a peer's export the consumer relays or a callback prop the host exports. Its failure passes through unchanged: ForgeFrame's own, such as `CLOSED`, with its code, and an application's with the first error's name and code, unless the application gave the error its own.

## When pending requests settle

- Requests time out, and teardown rejects the ones still pending.
- A request to a window that already reports itself closed is still posted, but waits at most 1 s, including a callback call. `closed` turns true at `window.close()`, while a Chromium or WebKit window can still answer, so the messenger shortens the wait instead of refusing the request.
- Remote callback calls (CALL and PEER_CALL) to an open window have no timeout, because the callback may still be running in the other window. They settle with its result, or reject on teardown.
- A BOOTSTRAP from a new host session rejects the consumer's calls to the replaced session. It resolves a props update that is still waiting (`resolvePending`), because the snapshot that BOOTSTRAP reads already carries the update. Bootstrap therefore never waits behind it for the acknowledgement timeout. The update may have gone to the iframe's previous window, so it is resolved whichever window it was sent to.
- Moving an iframe gives it a new window. The consumer then rejects its calls to the old window at once, as after a TEARDOWN. See [Moved iframes](render-bootstrap.md#moved-iframes).
- Host teardown posts a one-way TEARDOWN notice. The consumer then rejects its calls to that window, including calls the host never dispatched, and rejects later calls until the host starts a new session with BOOTSTRAP or INIT. Until then, props updates commit without being posted. The notice does not settle a PROPS request that is already pending: the host may already have rejected it, and resolving it would hide that error. A BOOTSTRAP resolves it, or its timeout rejects it.
- While calls to a window are pending, the bridge checks every 10 s, on a separate liveness channel, that the window still answers. An unanswered check rejects the calls. This covers documents that go away without teardown, such as a navigated iframe or an unloaded consumer page. The check is itself a request, so a window that closed during a call is found within about 11 s, and a page that navigated away within about 20 s.

## Pages kept for the Back button

A browser can keep a page and its iframes in the back/forward cache. Messages sent around that moment can be lost in both directions, and timers that ran out meanwhile can run before the messages that waited are delivered. The messenger owns the recovery, so nothing above it knows about kept pages.

- **While kept** (`pagehide` with `persisted`), a messenger stops its timeouts and posts nothing except a TEARDOWN. New requests become pending, and answers are held. A popup that comes back from a bank page still has to send them.
- **Once restored** (`pageshow` with `persisted`), it posts the held answers, then every unanswered request again under its ID, in order, with a full timeout. The liveness check is such a request too, so it cannot reject calls for the time in the cache.
- **The window that stayed.** A popup's page can be kept while the page that opened it is not, and messages sent to the popup meanwhile are lost. A restored popup therefore posts `forgeframe_restored`, and the consumer then repeats its unanswered requests to that window. The notice goes out before everything the popup held: a held call can make the consumer send a new request, which would overtake the lost ones. It takes no part in the numbering below, because its own number is higher than those of the popup's older requests that follow it.
- **Which page came back.** The notice carries the session ID and release that BOOTSTRAP carries. If another page of the widget had connected since, the consumer switches back as it does for a new session: it rejects calls to the replaced page, forgets its exports, and takes the origin of the page that returned. It then sends the current props, as it does when the last update may not have arrived. It sends none when a queued update has just brought them, or when that page has refused these props before, however the visitor moves between pages. An ordinary bank visit therefore causes no extra `onProps`. A failure of this update has no caller, so it goes to the instance's `error` event.
- **A page left before it had its props.** An update can go to a new page before its BOOTSTRAP is answered, so the page's origin counts from its request. The page can also export before it has its props, so what the replaced page left goes at that request too, before the origin changes. Otherwise a peer could see the old page's exports under the new origin. The page becomes the current one only if it is still shown when its props are ready. The messenger keeps the answer, so Forward can still start that page. If other answers have pushed it out, the messenger reads the props again, which no other request may do, because only this one is safe to repeat.
- **One run per request.** A request ID is the messenger's own random ID and a number that counts up. `ReceivedRequests` compares numbers, so it recognizes a repeated request without a list of all IDs. It ignores one that still runs, repeats a kept answer, and otherwise answers `CLOSED`, because running a payment twice is worse than an error. It keeps the last 50 answers of each window, and fewer when those before the newest are larger than 5,000,000 characters together. The newest one always stays. A new request that overtakes a lost one also makes the lost one reject.
- **Replaced callbacks.** A held call to a callback that the consumer has replaced meanwhile rejects with `CLOSED` and runs neither function. The old one must not run, because a page may call only what it was last given, and the new one can expect other arguments. The page has the new callback by the time it can try again.
- **New documents** in a window have another random ID, so their numbers start again. The numbers of earlier documents stay, because Back can restore a page that a later document of the same widget had replaced. An answer without functions still goes to such a page, although its session ended.

## Versions and features

- **One protocol for 3.x.** Every 3.x release keeps protocol 4, and a window refuses any other protocol before it sends anything. A 3.x release can add message fields and features, but it cannot change what the existing ones mean. `tests/browser/v3-release.spec.ts` runs each side against the published 3.0.0.
- **Release handshake.** The BOOTSTRAP request and response each carry the sender's package version and the list of optional features it supports, which is empty in 3.0. They travel only in these verified messages and in the `forgeframe_restored` notice, never in `window.name`. The receiver ignores unknown fields, unknown features, and malformed values.
- **Request IDs.** An ID stays `<sender>.<number>`, a window sends its IDs in rising order, and one messenger serves each channel in a window. A 3.0 receiver relies on all three to recognize a repeated request, so a later release must keep them.
- **Refusing.** A receiver refuses a request with an error, never with a result such as `{ success: false }`, which 3.0 reads as success. A caller accepts an error of any shape, so an answer is never dropped.
- **Asking.** Each transport keeps the other window's `RemoteRelease` for the current session, and replaces it when the host reconnects. Before code uses a feature, it calls `requireFeature(release, feature)`. That throws `VERSION_MISMATCH` with both versions, before anything is registered or sent.

## Function bridge

- **Identity.** A local function keeps its ID while it is retained, one for each set of call checks it is sent under. Remote wrappers are cached by ID, window, origin, and call checks, and the cache evicts beyond 500 entries. A local function is never evicted to admit another. The host puts one stable function in front of the wrappers of each top-level callback prop; see [Stable callbacks](props-pipeline.md#host-side).
- **Call checks.** `prop.function({ args, returns })` attaches one `FunctionChecks` object to its schema. The codec walks the local definition beside the value, through objects, arrays, tuples, and records, and hands each function's checks to the bridge. The window that owns the function checks the arguments before it runs; the calling window checks the result before the promise resolves. Checks never cross the wire, so each window enforces only its own definition. Schema validation does not wrap the function, because it runs many times per render and a new wrapper would change the callback's identity and ID.
- **Capacity.** Each prop or export snapshot admits at most 500 distinct functions. A function sent under several sets of checks counts once for each.
- **Batches.** New registrations are staged, and callable during delivery. An update batch removes stale references once it is acknowledged; a bootstrap batch completes as soon as serialization finishes.
- **Failed batches.** A failure before the delivery attempt rolls back only the new registrations. After an attempt, the other window may hold the new functions, so the bridge keeps both old and new references. A `VALIDATION` answer proves that it holds none of the new ones, so they are rolled back too. That pool is capped at 1,000. When it is full, registrations are rejected until an acknowledged retry with retained callbacks, or a new session, frees capacity.
- **Reconnection.** The reset for a verified new session runs inside queued bootstrap serialization, after earlier updates settle. It releases callable registrations but keeps their weak IDs, so callbacks the new host already acknowledged keep their identity. Teardown clears both.

### Functions in calls

Functions in the arguments and results of calls have a separate pool, `communication/call-functions.ts`, with IDs of its own. No later snapshot replaces them, so their lifetime follows the other window's garbage collector.

- **Counting.** The owner counts how often it sent each function. The receiver keeps one record per live wrapper, with the copies that arrived as that wrapper, and a `FinalizationRegistry` that reports the record when the wrapper is collected. The owner subtracts the reported copies and drops the function at zero. A function sent again while a release is on its way therefore survives.
- **Release message.** `forgeframe_call_release` carries `[id, copies]` pairs, one request for a whole collection. It is acknowledged so that one lost with a kept page is sent again, and counted once. Nobody waits for the answer. It is accepted only from the expected window, and malformed pairs are ignored. A window that never sends one only fills its own share of the pool.
- **Identity.** A function keeps its ID, one for each set of checks, while it is in the pool. The receiver reuses the live wrapper for a known ID and the same checks.
- **Capacity.** The pool holds 500,000 functions and rejects the next one with `CAPACITY`. It never evicts, because the other window may still call any of them. Firefox can leave 70,000 dropped wrappers uncollected in a burst of calls, so the limit is well above that.
- **Rollback.** A call or a result that fails before it is posted takes back only its own copies. Functions in an answer that was lost with a kept page, and then dropped from the kept answers, stay until the session ends. So do functions in an answer that arrives after a failed liveness check has rejected the call, because nobody decodes it. The limit bounds both.
- **Unknown functions.** A call to a missing function still decodes its arguments, so that the wrappers in them are collected and released.
- **Session end.** The host clears its pool on `destroy()`. The consumer clears its own on teardown, on close, and as soon as a new session's bootstrap request is verified, before anything is awaited. IDs are never reused, so late messages from an old session match nothing. A callback that settles after its session ended rejects instead of registering functions in the next one.
- **Promises.** One crosses as a function with a marker of its own (`communication/promise-values.ts`). The receiver calls it once, while it decodes, and hands out the promise of that call. Checks, limits, relaying, session ends and Back therefore need no second set of rules.
    - **Identity.** Each side keeps weak maps between a promise and its function. A received promise holds its function, so sending it again gives the same promise. One that rejected with `CLOSED` is asked for again.
    - **Rejections.** Recognizing a promise marks its rejection as handled in the window that sends it, and the receiver marks its own.
    - **Promises that never settle.** The owner waits for each result through a `WeakRef`. The app can keep such a promise for ever, and it would otherwise hold every closed instance that waited for it.
- **Peer calls** use a second pool in each transport, on the `PEER_CALL` bridge, with `forgeframe_peer_call_release`.

### Functions between peers

The consumer relays a peer call as two calls, so a function crosses twice. Each hop counts its own copies, and no message of the relay names the other hop.

- **Ownership.** The widget that created the function owns it. The page holds only a wrapper of it, and only in the pool of the widget that receives it. Its ID there means nothing to any other channel, so neither the page's code nor a third widget can reach the function.
- **Release.** When the receiver collects its copy, it releases the page's. Nothing else on the page holds the wrapper, so the page collects it and releases the owner's. The second release needs no code of its own.
- **Shares.** A pool counts the functions of each third session apart, through the session recorded with every wrapper (`communication/remote-wrappers.ts`), up to 100,000 each. The page's own functions keep the 500,000. One widget therefore cannot use up the share of another one or of the page.
- **Session end.** A pool that is cleared also removes its functions from the pools it was relayed into. Later calls to them reject with `CLOSED`, and the page does not keep a closed widget's functions until the other widget happens to collect them. The transport ends, resumes and clears both of its bridges together.
- **Page's own relays.** Application code on the page that passes one widget's function to another widget follows the same rules.

## Peer relay

Peer exports use a separate `PEER_CALL` bridge with the same source checks. Which peers a host sees is pure policy over facts observed from each indexed instance.

- **Opt-in on both sides.** A requester whose component has no `peers` option is refused with `VALIDATION`, and only components that set `peers` are listed.
- **Requester identity.** The uid and tag come from the consumer instance, never from the request.
- **Origins.** A peer is listed when its verified host origin equals the requesting host's browser-reported origin, including with `allTags`. A peer's `peers` matcher can admit other requesting origins.
- **Loading peers.** A peer whose host is still loading is matched by the origin the consumer opened it at, and listed without exports. Instances that were never opened are omitted.
- **Opaque origins.** Opaque (`"null"`) origins cannot be told apart. The messenger never admits an opaque sender, even under `'*'`, and a peer whose own host is opaque is never listed, even when its matcher matches.
- **Retention.** Discovery adds to the relay's registrations, up to 500 in total. A failed serialization rolls back the additions and keeps the peers a host already holds. Held peers survive prop batches and repeated discovery, but a peer's replacement exports retire its earlier functions. Reconnection clears the requester's old relay identities.

## Wire codec

Props, exports, and the arguments and results of calls share one codec (`communication/value-codec.ts`). The caller decides how functions register: props and exports use the transport's serialization batch, and calls use [their own pools](#functions-in-calls). [Serialization](serialization.md) covers how values convert to JSON.

- **Markers.** Functions, promises, `Date`s, errors and regular expressions are framed as marker records. A record is a marker when it has the reserved field `__forgeframe_wire_type__`, and only the codec writes a marker. Decoding ignores extra marker fields, and rejects a malformed marker or an unknown type with `VALIDATION`. A later 3.x release can therefore add fields to a marker; a new marker type needs a [feature](#versions-and-features), so that it is never sent to a window that cannot read it.
- **Escaping.** Every ordinary record that has the reserved field is escaped after its fields are converted, whatever the field's value, so user data never reads as a marker. Decoding restores it as data.
- **Rejected values.** Encoding rejects a value that JSON would change without an error, with its path; see [Serialization](serialization.md#rejected-values).
- **Call arguments.** Trailing `undefined` arguments are left out. One before another argument crosses as an `"undefined"` marker, which only that position accepts. The window that owns the function decodes the arguments before it checks them, and encodes the result after the callback has settled, outside the `try` that handles the callback's own error.
- **Safety.** Encoding rejects cycles, and both directions drop `__proto__` keys. Both recurse, so a value without an end stops with the browser's own stack error. A value nested more than 1,000 levels is tried with `JSON.stringify()` while it encodes, because an error after that would come too late to roll back its functions.
- **Order is part of the contract.** A page can see each read of its getters, `toJSON()` methods and Proxies, and those reads decide which error wins. A faster walk must keep them all, in order. The result must also stay the same when a page replaces a built-in such as `Date.prototype.toISOString`; how often the walk calls its own array helpers is not part of the contract. `tests/reference-wire-codec.ts` holds the walk of 3.0.0 as the definition, and the [wire codec comparison](../developing.md#wire-codec-benchmark) checks both against each other.
