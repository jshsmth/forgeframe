# ForgeFrame Test Index

Which suite to run or extend, and the fixtures and conventions they share. Paths are relative to `packages/forgeframe/tests`. The test titles in each file are the detailed list of what it covers.

## Commands

| Task | Command |
|------|---------|
| Run unit and integration tests | `npm run test:run -w forgeframe` |
| Run them with coverage thresholds (no separate test run needed) | `npm run test:coverage -w forgeframe` |
| Run one file | `npm run test:run -w forgeframe -- tests/unit/<file>.test.ts` |
| Typecheck type assertions and all unit, integration, and browser fixtures | `npm run typecheck:tests -w forgeframe` |
| Typecheck integration fixtures only | `npx tsc -p packages/forgeframe/tests/integration/tsconfig.json --noEmit` |
| Run browser tests (repository root) | `npm run test:browser` |

## Which kind of test

| Kind | Use it for |
|------|------------|
| [Integration](#integration-tests-integration) | Behavior that crosses the consumer and host, or React DOM. Start here for public behavior. |
| [Unit](#unit-tests-unit) | One module's policy, a browser API failure, or a state that a real consumer and host cannot easily reach. |
| [Browser](#browser-tests-browser) | Anything jsdom does not implement: real origins, navigation, layout, focus, popups, and sandboxing. |
| [Type](#type-tests-typecheck) | Inferred and rejected public types. |
| [Package](#package-check) | The published tarball and the documentation examples. |

## Unit tests (`unit/`)

### Components and consumer

| Suite | Covers |
|-------|--------|
| `call-functions.test.ts` | The counts behind functions in calls: copies on their way while a release arrives, rollback, malformed releases, and releases from another window. |
| `component.test.ts` | `create()` option checks and migration errors, and one instance's validation, rendering, and updates without a host. Prop-definition rules beyond the common cases belong in `prop-definition-checks.test.ts`. |
| `component-events.test.ts` | The public `instance.event` subscriber: order, `once`, unsubscribing, changes during dispatch, and handler failures. `integration/lifecycle-events.test.ts` covers which events a real host causes. |
| `component-instance-index.test.ts` | The internal index of active instances. |
| `component-node-runtime-transition.test.ts` | A component defined in Node with a relative URL, whose origin check waits for a browser. |
| `consumer-lifecycle.test.ts` | Handshake admission, spoofed messages from other windows, render and close guards, cancellation at each render stage, and teardown order. |
| `consumer-window-controls.test.ts` | Focusing, resizing and closing the iframe or popup, including a popup that is not open, and the controls loading templates receive. |
| `consumer-prop-callbacks.test.ts` | Callback props across updates: the previous callback stays callable until the host acknowledges the next, and updates send one at a time. |
| `consumer-navigation.test.ts` | Relative URLs and the document base: which origin is checked, and that navigation stays pinned when the base changes. |
| `consumer-peers.test.ts` | The pure peer discovery policy: who may ask, who is listed, and opaque or still-loading peers. |
| `consumer-props-queue.test.ts` | The update queue before a host connects: order, reentrant updates, failure recovery, and cancellation. |
| `consumer-renderer.test.ts` | Ownership of iframe, popup, and container elements; loading styles; show and hide precedence; POST form submission; and cleanup. |
| `consumer-transport.test.ts` | Origin trust, bootstrap and INIT sessions, callback retention after a failed send, and handshake timeouts. |

### Host

| Suite | Covers |
|-------|--------|
| `host-lifecycle.test.ts` | Host props with a stubbed bootstrap response: updates, subscribers, reserved names, and withheld props. Also start-up guards and repeated `destroy()`. |
| `host-security.test.ts` | `consumerOrigins` enforcement, selection of the consumer origin, and a same-page retry after a rejected origin. |
| `consumer-origin-policy.test.ts` | The host's allowlist decision over a supplied consumer origin, without a browser. `host-security.test.ts` covers how the host obtains that origin. |
| `host-transport.test.ts` | INIT, exports, focus, peer requests, and teardown at the host's messaging boundary. |
| `host-handshake-errors.test.ts` | Failed BOOTSTRAP and INIT exchanges, each reported once on the `error` event. |
| `handshake-failure.test.ts` | The error code a failed handshake gets. |

### Messaging

| Suite | Covers |
|-------|--------|
| `bridge.test.ts` | The function bridge: callback identity, the 500-callback limit, batches and rollback, liveness checks, and encoding. Callback behavior through real props belongs in `integration/function-prop-bridge.test.ts`. |
| `messenger.test.ts` | One messenger: requests and responses, timeouts for open and closed windows, origin trust, target normalization, and teardown. |
| `messenger-routing.test.ts` | Several component channels that share a window and origin. |
| `received-requests.test.ts` | Requests that arrive again: which run, wait, or get their answer repeated. |
| `release.test.ts` | The other window's version and features, read from a complete or malformed handshake. |
| `protocol.test.ts` | Message envelopes, serialization, and malformed input. |
| `wire-codec-reference.test.ts` | The wire codec against the plain walk in `reference-wire-codec.ts`, on a sample of the [benchmark's](../../../docs/developing.md#wire-codec-benchmark) generated values and on nodes, events and other windows: message text, errors, and what user code runs. |

### Props and schemas

| Suite | Covers |
|-------|--------|
| `prop-schema.test.ts` | The `prop.*` builders: validation, refinements, defaults, presence, and copied construction arguments. |
| `prop-fast-paths.test.ts` | The shortcuts of `prop.*` schemas against the general route that other libraries' schemas take, on seeded and hand-written values. Also a `prop.*` schema whose `validate` was replaced, in every container. |
| `nested-foreign-schema.test.ts` | Call checks of function schemas that another copy of ForgeFrame made. |
| `prop-definition-checks.test.ts` | Declaration checks shared by `create()` and `initHost()`: accessors, `deliverTo`, parameter names, and unknown options. |
| `props.test.ts` | Normalization, the unchanged-output check, the delivery policy, and query/body parameter encoding. |
| `prop-update.test.ts` | Pure update policy: which keys to normalize and which origin receives the update. |
| `props-serialize.test.ts` | Root rules of the props codec, including the `__proto__` filter that only a crafted message reaches. |
| `realm-values.test.ts` | Recognition of `Date`s and ordinary records from other windows. |
| `schema.test.ts` | Standard Schema detection, issue formatting, and rejected asynchronous schemas. |
| `schema-contract.test.ts` | The contract with real Zod and Valibot schemas. |
| `schema-interoperability.test.ts` | Minimal and callable (ArkType-style) Standard Schemas. |

### Rendering and windows

| Suite | Covers |
|-------|--------|
| `iframe.test.ts` | Creating, sizing, showing, hiding, and destroying the iframe element, and its reserved attributes. |
| `iframe-configuration.test.ts` | CSS and attribute encoding, and the sandbox decision. |
| `auto-resize.test.ts` | Which content sizes `autoResize` reports, which it skips, how it finds the followed element, and when it stops because the content follows the window. |
| `render-templates.test.ts` | The default templates and the prerender swap, including its fade timing. |
| `popup.test.ts` | Popup open, close, focus, resize, close detection, and blocker detection. |
| `popup-layout.test.ts` | Popup position and polling backoff from supplied numbers. |
| `dimension.test.ts` | Dimension conversion and fallbacks. |
| `window-helpers.test.ts` | Origin reads and matching, and opener and parent lookup. |
| `window-name-payload.test.ts` | The `window.name` payload: size limit, protocol classification, and ForgeFrame-window detection. |

### React

| Suite | Covers |
|-------|--------|
| `react-prop-queue.test.ts` | The wrapper's commit queue and its single retry, without mounting React. Mounted behavior belongs in the two React integration suites. |

### Shared utilities

| Suite | Covers |
|-------|--------|
| `error.test.ts` | Normalization of thrown values, including ones that cannot be converted to text. |
| `origin-pattern.test.ts` | Accepted and rejected origin matchers, wildcard matching, and stateless `RegExp` tests. |
| `url.test.ts` | Host URL resolution, and query parameters appended without changing the existing URL. |
| `utils.test.ts` | IDs, the cleanup manager, and promise timeouts. |

### Package and entry points

| Suite | Covers |
|-------|--------|
| `internal-names.test.ts` | The property names that the build shortens: each is used, and none is public, on the wire, or read from another copy of ForgeFrame. |
| `package-contract.test.ts` | `package.json` exports and peers, README package claims, the build order, bundle size budgets, and the Release workflow's version, tag, and permission rules. |
| `index-node-smoke.test.ts` | Both entry points without browser globals: exported values, component definitions, and React server rendering. |
| `index-side-effect-free.test.ts` | That importing either entry point starts nothing. |

## Integration tests (`integration/`)

Most of these suites run a consumer and a host in separate jsdom windows, through public APIs.

### Start-up and lifecycle

| Suite | Covers |
|-------|--------|
| `consumer-host-handshake.test.ts` | The iframe handshake, host restart and retry, and updates requested while `render()` is running. |
| `popup-host-handshake.test.ts` | The popup handshake, a blocked popup, loading cleanup, and cross-origin resizing. |
| `body-param-bootstrap.test.ts` | `bodyParam` POST navigation, which updates the initial request includes, and the failure reported when the iframe moves. |
| `host-startup.test.ts` | `initHost()`: arguments, the allowlist, the component form, one active host, `autoInit: false`, and the `Host` handle. |
| `protocol-version.test.ts` | `window.name` metadata, `isHost()`, and errors between different ForgeFrame versions. |
| `v2-release.test.ts` | The published 2.x release (`forgeframe-v2`, an npm alias in the root `package.json`) against this version: neither pairing starts, and both sides say why. |
| `release-handshake.test.ts` | The version and features exchanged in BOOTSTRAP, and a later 3.x release that sends an extra field and an unknown feature. |
| `error-causes.test.ts` | What an application's error carries to the other window: message, name and code, getters that throw, forwarding, a malformed `cause`, and a ForgeFrame code from a later release. |
| `naming-and-errors.test.ts` | Option names end to end, and the error code and `cause` of each kind of failure. |
| `secure-defaults.test.ts` | Default origin and sandbox behavior: a `'*'` host, function URLs, and each `sandbox` value. |
| `lifecycle-events.test.ts` | Event order across a real host, the `exports` event, and `cspNonce`. |
| `instance-tracking.test.ts` | `closeAll()`, `Component.instances`, and the removed `eligible` and `children` options. |
| `page-cache.test.ts` | A page kept in the back/forward cache, with simulated events: `cached` and `restored`, and calls, updates, timeouts, liveness checks and releases that were open or made meanwhile, also when only a popup's page is kept. |
| `teardown.test.ts` | Listeners, frames, and watchers that `close()` removes, a popup closed by `pagehide`, and when `autoResize` measures. |

### Props, callbacks, and exports

| Suite | Covers |
|-------|--------|
| `props-sync.test.ts` | Updates after connection: host snapshots, rejection and recovery, withheld or undeclared fields, `undefined`, and `onProps` subscriptions. |
| `undeclared-props.test.ts` | A prop the component does not declare, at creation and in updates, and a host that drops one it does not know. |
| `call-functions.test.ts` | Functions in the arguments and results of calls: their checks and identity, how long each window keeps them, the limit of 500,000, and what a session end drops. |
| `call-values.test.ts` | Dates, `undefined`, marker-shaped data, rejected values and events in the arguments and results of callback props and exported methods. |
| `error-values.test.ts` | Errors and regular expressions as values, in every place a value can go, with and without a schema. |
| `promise-values.test.ts` | Promises as values, in every place a value can go: checks, updates, limits, rejections, and the end of a session. |
| `peer-functions.test.ts` | Functions and promises in calls between two widgets that the page relays: checks, who can call them, limits, collection, and the end of either session. |
| `class-instances.test.ts` | Class instances without enumerable fields, from this window or another, which reject wherever a value can cross, and the similar objects that still cross. |
| `rejected-values.test.ts` | Values that JSON would change, from this window or another, in props and exports, and user data with the reserved marker field. |
| `destroyed-host-updates.test.ts` | Updates after `host.destroy()`: nothing is sent, the next host session gets the latest props, and restarts with updates in flight. |
| `schema-self-acceptance.test.ts` | The rule that a schema accepts its own output, through `create()`, rendering, updates, and the host, and host defaults for props that were not sent. |
| `function-schemas.test.ts` | `prop.function({ args, returns })`: argument and result checks, nested callbacks, exported methods, and refused definitions. |
| `function-prop-bridge.test.ts` | Remote callbacks: results, errors, long calls, capacity, reconnection, saved top-level callbacks, and a host that stops answering. |
| `host-controls-routing.test.ts` | Host controls, export and peer capacity, peer discovery, and spoofed messages. |
| `exports-schema.test.ts` | The component `exports` schema in both host forms. |
| `prop-rechecks.test.ts` | Prop values that a callback, validator or transform changes in the middle of a render or an update, and callbacks that close the instance. |
| `array-prop-transport.test.ts` | Missing array entries: where they are rejected, and which props are exempt. |
| `object-prop-roundtrip.test.ts` | Records that look like wire markers, `toJSON()` output, boxed values, and values JSON cannot encode. |
| `cross-realm-props.test.ts` | `Date`s, records, arrays, and raw JSON from other windows. |

### React wrapper

| Suite | Covers |
|-------|--------|
| `react-host-sync.test.ts` | Real React DOM with a real host: commits, refs, `instanceRef`, callbacks, StrictMode, prop changes after the host is destroyed, and recovery. |
| `react-driver-faults.test.ts` | Real React DOM with a stand-in component whose promises settle on demand. Use it for stale results, failed updates, and throwing callbacks. |

`helpers.ts` is the harness. It connects the two windows through real `postMessage` dispatch and `window.name` payloads. Its bootstrap helpers:

- start the host with public `initHost()`: with a component when the test passes one, otherwise with the test's prop definitions;
- set `consumerOrigins` to the harness's consumer origin unless a test overrides it;
- return the `Host` handle and the value of `ready`.

`renderWith()` renders a component and starts its host in one call, and `mountContainer()` adds an empty container to the page.

Fixtures type prop definitions by the props they produce.

## Browser tests (`browser/`)

Each suite runs in Chromium, Firefox, and WebKit against separate local origins. Install the engines with `npx playwright install chromium firefox webkit`, then run `npm run test:browser` from the repository root. WebKit covers the Safari engine; it does not replace testing on physical Safari or devices.

| Suite | Covers |
|-------|--------|
| `navigation.spec.ts` | The production library across origins: GET and POST navigation, redirects, reconnection, teardown, loading layout, and prop and export transport. |
| `reveal.spec.ts` | The iframe's opacity on each animation frame after the loader is removed: eager and lazy fades, a `show()` during loading, and `fadeDuration: 0`. Also the default loader's animation in the page and in a shadow root. |
| `dimensions.spec.ts` | The size of the loader and iframe for `dimensions` and `resize()` in percentages, an iframe that follows its container, and a small widget in a page area with a large line height or an indent. |
| `lazy-loading.spec.ts` | When `initTimeout` starts for a `loading="lazy"` iframe: far down the page, scrolled into view, and loaded early below the fold. |
| `prerendered-page.spec.ts` | An eager, a lazy and a POST iframe, and a broken host, on a page Chromium prerenders for longer than `initTimeout` before the visitor opens it. Chromium only: the other engines do not prerender. |
| `popup-finish.spec.ts` | A popup that calls a function and closes itself at once while the page that opened it is busy with its own work. |
| `page-cleanup.spec.ts` | What the page does without `close()`: leaving or reloading it while a popup is open, removing the iframe, and short removals that keep it. |
| `slow-network.spec.ts` | An iframe or popup host whose page or script is slow, fails, or is cut off partway, and a browser that goes offline: just before and after `initTimeout`, a dialog open for longer than it, a retry, an offline update, and an update during a slow reload. |
| `impatient-visitor.spec.ts` | Double-clicks, quick opening and closing, 200 updates while loading, and closing an iframe or popup in every phase of loading: how each promise settles, which events fire, and that no iframe, popup, timer or listener is left. |
| `consumer-window.spec.ts` | Messages a widget sends through `host.getConsumerWindow()`, to the right and to the wrong origin, before and after a reload. |
| `loading-events.spec.ts` | What an iframe or popup shows when `prerender` and `prerendered` fire, and closing it then. |
| `popup-features.spec.ts` | Where `popupFeatures` places a popup. WebKit on Linux does not place windows, so there it checks only what ForgeFrame asks for. |
| `popup-loading.spec.ts` | The spinner or `popupPrerenderTemplate` a popup shows until its host page arrives, also under a nonce CSP and `Cross-Origin-Opener-Policy`, and closing it before then. |
| `supplied-popup.spec.ts` | A popup the page opens on the click and passes to `render()` after asynchronous work, by GET and POST: closed by the user, showing another page, shared by two renders, and under `Cross-Origin-Opener-Policy`. |
| `self-sizing.spec.ts` | A host that sizes its iframe to its content, with `autoResize` and with the documented `ResizeObserver` pattern, content that animates, follows the iframe's height, grows once in the frame that resizes it, or arrives late in an empty page, a page hidden or emptied while `autoResize` waits for its height to settle, with default and custom loading content, for hosts on the same and on another site. |
| `values.spec.ts` | Values that need more than JSON, in props, exports, arguments and results, between a page and a widget on another site. Also values made in another window. |
| `wire-codec.spec.ts` | The comparison of `unit/wire-codec-reference.test.ts` in each browser, with its own nodes, events and error texts, and with a window of another site. |
| `v3-release.spec.ts` | The published 3.0.0 (`forgeframe-v3`, an npm alias in the root `package.json`) against this version, in both directions, in an iframe and a popup, on pages that forbid `eval()`: the first props, an update, calls both ways with `Date`s and functions, errors, and rejected values. |
| `auto-width.spec.ts` | A width that follows the content: containers, borders, right-to-left pages, percentages, one element that comes and goes or whose styles seem to tell its width, scroll positions, also of text fields and in a shadow root, animations, scroll bars that take space, zoom, and content that never settles. Zoom is a device scale factor. Firefox shows scroll bars only on a display, so those tests need `xvfb-run` there. |
| `hidden-layout.spec.ts` | Widgets with `autoResize` in a closed tab panel, accordion or dialog, in a scrolling area, a carousel, a `content-visibility` section and a shadow root: eager and lazy, shown and hidden repeatedly, a dialog closed while its widget loads, a widget hidden through ForgeFrame or shown full screen, and a page that copies the widget's element. |
| `small-screen.spec.ts` | A widget on a phone-sized page that is turned, zoomed and narrowed while it is open. The test changes the viewport and the CSS zoom; it cannot turn a device or pinch to zoom. |
| `late-props.spec.ts` | When a host must call `onProps()`: before `ready`, directly after it, late with the live props object, and from a React effect. |
| `background-tab.spec.ts` | A visitor in another tab: rendering, updating, a timeout, closing the popup and growing content while the page is really hidden, a page suspended longer than `initTimeout` with a ready or a loading widget, and one restored from the back/forward cache. Chromium only: Playwright cannot produce these states in the other engines. |
| `kept-popup.spec.ts` | A popup whose visitor goes back from a second widget page and from a bank page, with the real cache of WebKit: each callback runs once, calls made meanwhile arrive, and the first page gets the current props. |
| `page-cache.spec.ts` | An iframe widget on a page kept for longer than every timeout and restored with Back: the events, and a call and an update made while leaving. It uses the real cache of each engine; WebKit only on Linux. |
| `page-history.spec.ts` | History length, Back inside an iframe or popup host, a host that moves to another allowed address, what its new page exports before it has its props, and route changes while a widget loads. |
| `widget-clicks.spec.ts` | Clicks inside an iframe widget: a download, `confirm()`, a `_top` link and a new tab that downloads, each blocked by the default sandbox and allowed by its token, and a page callback that opens a window while the click still counts. |
| `bank-visit.spec.ts` | An iframe and a popup whose host page goes to a third origin and comes back on another page of the host, with an update sent meanwhile. |
| `visited-popup.spec.ts` | An open popup the visitor reloads during an update, or leaves and returns to, a download from the page behind it, and two popups of one component side by side. |
| `moved-frame.spec.ts` | An iframe the page moves to another parent: reconnection, updates in flight, moves while loading, `moveBefore()`, and the reported failure of a POST iframe. |
| `v2-guarantees.spec.ts` | Sandbox enforcement, a forged message from another origin, a popup the user closes, a blocked popup, and calls to a window that has closed. |
| `start-focus.spec.ts` | A widget that focuses its own field as it starts, while the visitor is in a field of the page. |
| `live-widget.spec.ts` | Running widgets: plain HTTP sites, which are not a secure context, a widget inside a widget across three origins, visibility and focus, host errors, `closeAll()`, and waves of concurrent instances. |
| `mixed-copies.spec.ts` | A page with the classic script and the ES module that takes `prop` from one and runs the component with the other, on the consumer and on the host. |
| `script-tag.spec.ts` | The classic script on both pages, under a nonce CSP and an integrity hash: iframe and popup journeys, two copies of the script on one page, a refused file, and the one global it adds. Also runs the HTML examples in the script tag guide. |
| `call-values.spec.ts` | A `Date` and a function in arguments and results, through a callback prop and an exported method, in an iframe and a popup, browser objects and windows that reject because JSON cannot see their data, and a function that is collected once the other window lets go of it. |
| `peer-exports.spec.ts` | Peer discovery and callable peer exports, for same-origin hosts and across host origins. |
| `peer-calls.spec.ts` | Every kind of value in one call between widgets of two origins, collection across both hops, a widget that closes, reloads or moves with calls open, and the heap after thousands of calls. |
| `peer-page-cache.spec.ts` | Open calls, functions and promises between two widgets when the browser keeps their page and Back restores it. |
| `react-journey.spec.ts` | React and the production `forgeframe/react` entry, in normal and StrictMode, also hidden behind a Suspense fallback. It uses development React on purpose, because only that build replays effects. |

Shared files:

| File | Provides |
|------|----------|
| `global-setup.ts` | Builds every bundle once in an ordinary run, before the first test. Watch and UI mode skip it, because one setup there covers many runs. |
| `library-build.ts` | The production library, the classic script and the bundled fixtures. A spec reads what `global-setup.ts` built, or builds its own when there is none. It maps each entry and shared chunk to the path it is served at (`/library.js` for the root entry), so a spec serves every chunk. |
| `servers.ts` | Starts a spec's servers, such as `serveLibrary()` for a page with the built library, and closes them after it. |
| `keeping-browser.ts` | Starts each engine with its back/forward cache on, which Playwright turns off. |
| `chromium-process.ts` | Starts Chromium outside Playwright, whose pages are never hidden, frozen, restored from the back/forward cache or prerendered. |
| `hold-navigation.ts` | Holds a navigation until the test releases it. |
| `widget-fixture.ts` | A consumer page, a widget with a text, a field and a Save button on another site, and checks for what a visitor notices: the widget is usable, or nothing of it is left. |
| `late-props-react.ts` | The React exports that the host page in `late-props.spec.ts` uses. |
| `react-journey-fixture.ts` | The consumer page that `react-journey.spec.ts` bundles. |

Tests run in parallel on four workers, each with its own headless browser. In a run of all engines, Chromium and Firefox get at most two workers each: Firefox computes while Chromium's tests wait. With `--project`, one engine gets every worker. Tests from one file can run in different workers, or in several rounds of the same worker, so:

- set up fixtures in `beforeAll`;
- empty shared arrays, such as `servers`, in `afterAll`;
- add `-- --workers=1` for a headed run, where windows compete for focus.

CI runs each engine in its own job, on Node 24 in the Playwright container image; keep the image tag in step with `@playwright/test`. With `CI` set, `test.only` is forbidden, and a failed test is retried once but still fails the run if it then passes. CI uploads the `playwright-report-<engine>` artifact, with a trace and screenshots for every failed attempt and a video of the retry only, which may have passed. Open a trace with `npx playwright show-trace <trace.zip>`. A local failure keeps a trace and a screenshot, without the trace's film strip and without a video, because those record every passing test too. To get the film strip, run `npm run test:browser -w forgeframe -- --trace retain-on-failure`; set `CI=1` to get everything that CI records.

## Type tests (`typecheck/`)

Compare inferred types with `IsEqual`, not one-way annotations or mutual assignability. Invalid inputs use a documented `@ts-expect-error`.

| File | Covers |
|------|--------|
| `component-inference.typecheck.ts` | Types inferred by `create()`: props, factory input, exports, and updates. Also rejects removed options, exports, and types. |
| `host.typecheck.ts` | `initHost()` in both forms, the `Host` handle, and withheld props. |
| `security.typecheck.ts` | Origin, `peers`, and `sandbox` options. |
| `events.typecheck.ts` | Event names and payloads, and the return types of instance methods. |
| `errors.typecheck.ts` | `ForgeFrameError` and its exact set of codes. |
| `prop-schema.typecheck.ts` | `prop.*` builder inference, defaults, and optionality. |
| `schema.typecheck.ts` | Standard Schema types, and names that are not exported. |
| `call-functions.typecheck.ts` | Functions and `Date`s inside call arguments and results, on each side. |
| `remote-values.typecheck.ts` | Callbacks, exports, and dates as the other window sees them. |
| `react-jsx.tsx` | `forgeframe/react` props, refs, and `instanceRef`. |
| `assert.ts` | Helpers: `IsEqual` (exact, so `any`, `readonly`, and optional modifiers count), `Assert`, and `Simplify`, which flattens an intersection before comparing. |
| `standard-schema-spec.ts` | Helper: the official Standard Schema types, restated to check assignability without a dependency. |

## Package check

`npm run test:package` packs the built library and installs it in an isolated project. It then checks:

- **Root types:** the README **Define a Component** example and a typed consumer compile under strict NodeNext resolution before React is installed, so the root types need no React. They compile again with TypeScript 5.0, the oldest supported version.
- **Declarations:** a library that exports components can emit its own declaration files.
- **Classic script:** `forgeframe.global.js` runs outside a module, adds only `ForgeFrame`, and offers the same exports as the root entry.
- **React entry:** the README React **Basic Usage** example and a typed consumer compile, and the entry exports only `createReactComponent`. React is linked from the repository's own dependencies.
- **Runtime:** callback defaults and `initHost()` work without browser globals, `require()` loads the root entry, and removed exports are absent.
- **Documentation:** every TypeScript example in the root README and in `docs/` compiles, except in the v1 migration guide.

Rules for documentation examples (`scripts/check-document-examples.mjs`):

- A first line that names a file, such as `// login-form.ts`, defines that module for every other example. Two blocks cannot name the same file.
- Other relative imports get stubs. ForgeFrame exports that a snippet uses without importing are imported, and other undeclared names are declared `any`.
- `<!-- readme-check: skip -->` before a block skips it.

## Shared fixtures

| File | Provides |
|------|----------|
| `setup.ts` | Per-file setup, described below. |
| `jsdom-environment.ts` | Vitest's jsdom environment, plus the hook that `setup.ts` uses to replace the window. |
| `require-value.ts` | `requireValue` throws for a missing fixture value, instead of letting a test skip an assertion. |
| `forgeframe-error.ts` | `forgeFrameError(code, message?)`, an asymmetric matcher that requires a `ForgeFrameError` with that `code`. |
| `collect-garbage.ts` | Collects garbage and waits for finalizers, creates a function that only a weak reference knows, and checks that nothing holds a value any more. |
| `consumer-bridge.ts` | Reads the callback IDs a consumer sent and calls them as the host does, to check whether a callback is still held. |
| `render-validation.ts` | Runs the schema and `validate` checks of render admission without opening a host. |
| `peer-host-origin.ts` | Marks unrendered instances as connected to a verified host origin, so peer tests need no host per peer. |
| `frame-window.ts` | `createFrameWindow`, a real second window, open or reported closed. Use it instead of casting a partial object to `Window`. |
| `reference-wire-codec.ts` | The wire codec of 3.0.0 as a plain walk, which defines what the codec in `src` must do. Change it only together with a rule. |
| `wire-codec-versions.ts` | The two codecs in the form that the comparison takes. |
| `posted-messages.ts` | Dispatches a request to the page or to a harness window, and reads the replies posted to a recording window. |
| `host-fixtures.ts` | The payload and host that the host lifecycle suites share. |

`setup.ts` runs before every unit and integration file:

- **Fades.** It sets the prerender fade to zero, so a render does not wait 100 ms. A suite that checks the fades sets `fadeDuration`.
- **Isolation.** Test files share workers (`isolate: false`), so it gives each file a new jsdom window and fresh source modules, without mocks from earlier files. Packages from `node_modules` and Node's own globals stay shared: restore anything a test changes on them.

## Naming

- Name files `<module-or-scope>.test.ts` after the module or concern under test.
- Name top-level `describe` blocks after the primary module or behavior area.
- Write `it(...)` titles as expected behavior with explicit context, such as the function name for guard and error branches.

## Writing tests

**What to test.** Start from a supported public behavior or a reproduced failure. Test it at a public boundary, with a real consumer and host or React DOM when it crosses layers, and replace browser APIs only at the environment boundary. Keep a focused policy or fault-injection case when it adds distinct evidence, and remove wiring assertions that public tests supersede.

**What to assert.** Assert literal outcomes that do not depend on the implementation. Cover acceptance and, where meaningful, rejection and recovery. Keep schema inputs and normalized outputs explicit in fixtures. Assert errors by `code`, which callers branch on, and add message text only when the test is about it. A suite that calls `vi.resetModules()` gets a new error class per test, so it matches `name` and `code` with `expect.objectContaining` instead of `forgeFrameError`.

**Waiting.** Wait on an observable outcome, not a fixed number of microtask ticks:

- For something that should happen, use `vi.waitFor`.
- For something that should not, first wait for the work to finish, as `waitForReply` in `posted-messages.ts` does, or pair the check with a positive control on the same path.
- Under fake timers, use `vi.advanceTimersByTimeAsync`, which also runs the promise callbacks each timer schedules.

**Types.** `npm run typecheck` compiles all fixtures with the library's strict settings, and Vitest does not check types, so run both. Mark an intentionally invalid public input with a documented `@ts-expect-error` at that fixture only.

**Before you finish.** Confirm that a new test fails when the behavior is removed, then restore the source.

## Coverage

Thresholds sit just under the current totals: statements 99, branches 96.5, functions 99, lines 99. The origin, allowlist, sandbox, and window-name checks have stricter ones:

| Files | Threshold |
|-------|-----------|
| `consumer-origin-policy.ts`, `iframe-configuration.ts`, `name-payload.ts` | 100% of everything |
| `messenger.ts`, `security.ts`, `origin-pattern.ts` | 100% of statements, functions, and lines |

When a change lowers coverage, add the missing test instead of lowering a threshold. Coverage only points to candidates: supported behavior and failure impact decide whether a test is worth adding. Do not add casts, mocks, exclusions, or threshold changes only to reach 100%.
