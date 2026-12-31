---
name: guide/script-tag
title: Script tag
desc: Loading ForgeFrame from a script tag, with integrity hashes and self-hosting.
created: 2026-12-29T01:33:12Z
updated: 2026-12-31T00:49:00Z
---

# Script tag

Use a script tag when a page has no build step, such as a WordPress site or an older app. If you use a bundler, [install the npm package](../../README.md#installation) instead: it includes types, and a host page that imports only `initHost` downloads less.

There are two ways to load ForgeFrame without a build step:

| | Classic script | ES module |
|---|---|---|
| File | `dist/forgeframe.global.js`, from 2.4.0 | `dist/forgeframe.js` |
| Use | `ForgeFrame.create(...)` | `import { create } from '...'` |
| Integrity hash | Yes, one hash covers the whole library | No; a plain `import` has no integrity check |

The React wrapper is available only from npm. Both files need Chrome 93, Firefox 92, Safari 15.4 or later.

## Load the classic script

The script adds one global, `ForgeFrame`, with everything the `forgeframe` entry exports: `create`, `prop`, `initHost`, `isHost`, `closeAll`, `ForgeFrameError` and `VERSION`.

On the consumer page:

```html
<div id="payment"></div>

<script
  src="https://cdn.jsdelivr.net/npm/forgeframe@3.0.0/dist/forgeframe.global.js"
  integrity="sha384-REPLACE_WITH_THE_HASH"
  crossorigin="anonymous"
></script>
<script>
  const PaymentForm = ForgeFrame.create({
    tag: 'payment-form',
    url: 'https://pay.example.com/checkout',
    props: {
      amount: ForgeFrame.prop.number(),
      onSuccess: ForgeFrame.prop.function({
        args: [ForgeFrame.prop.object({ transactionId: ForgeFrame.prop.string() })],
      }),
    },
  });

  PaymentForm({
    amount: 99.99,
    onSuccess: (txn) => console.log('Payment complete:', txn),
  })
    .render('#payment')
    .catch((error) => console.error(error.code, error.message));
</script>
```

On the host page, load the same file, then start the host. `REPLACE_WITH_THE_HASH` stands for the hash that you [work out below](#load-it-safely). Classic scripts have no top-level `await`, so use `then()` or an `async` function:

```html
<p id="total"></p>
<button id="pay">Pay</button>

<script
  src="https://cdn.jsdelivr.net/npm/forgeframe@3.0.0/dist/forgeframe.global.js"
  integrity="sha384-REPLACE_WITH_THE_HASH"
  crossorigin="anonymous"
></script>
<script>
  const host = ForgeFrame.initHost({
    props: {
      amount: ForgeFrame.prop.number(),
      onSuccess: ForgeFrame.prop.function({
        args: [ForgeFrame.prop.object({ transactionId: ForgeFrame.prop.string() })],
      }),
    },
    consumerOrigins: ['https://shop.example.com'],
  });

  if (host) {
    host.ready.then((props) => {
      document.getElementById('total').textContent = `$${props.amount}`;
      document.getElementById('pay').onclick = async () => {
        await props.onSuccess({ transactionId: 'TXN_123' });
        await host.close();
      };
    });
  }
</script>
```

The two sides can load ForgeFrame differently. A partner can use the script tag while your host page uses the npm package. Both sides need ForgeFrame 3. The versions do not have to be equal, because every 3.x version can talk to every other one.

If `ForgeFrame` is undefined, check the library tag:

- **Order:** it comes before the script that uses it, without `async` or `defer`. An inline script does not wait for a deferred file.
- **Type:** it has no `type="module"`, which keeps the global out of `window`.

Load ForgeFrame once per page. Two copies, such as this script and an npm bundle, can both render, but they are separate: `closeAll()` closes only the components of its own copy, `instanceof ForgeFrameError` fails for an error from the other copy (check `error.code` instead), and `initHost()` cannot see a host that the other copy started.

## Load it safely

A script tag gives the file full access to your page, so control what it can load:

- **Pin an exact version.** An address without a version, or with only `@3`, changes under you when a release comes out.
- **Add an integrity hash.** The browser then refuses a file that has changed. `crossorigin="anonymous"` is required for the check to work on another origin.
- **Host the file yourself on payment, sign-in and account pages.** Then no CDN can change or withhold it. Copy `forgeframe.global.js` from the npm package to your own site.

Work out the hash from the npm package rather than from the CDN, so that it checks the CDN's copy:

```bash
npm install forgeframe@3.0.0
```

```bash
openssl dgst -sha384 -binary node_modules/forgeframe/dist/forgeframe.global.js | openssl base64 -A
```

Put `sha384-` before the result in the `integrity` attribute.

If the page sends a Content Security Policy:

- **`script-src`:** allow the library file. Your own inline scripts, like the ones on this page, also need a nonce or hash, or move them to a file you host. ForgeFrame does not need `'unsafe-eval'`.
- **`frame-src`:** on the consumer page, allow the host's origin. Popups do not need it.
- **`style-src`:** the default loading spinner adds a `<style>` element. Pass [`cspNonce`](api-reference.md#component-options) to allow it. Without it, the component still works but the spinner has no styles.

## Load it as an ES module

Every release has this file. On the consumer page:

```html
<div id="payment"></div>

<script type="module">
  import { create, prop } from 'https://cdn.jsdelivr.net/npm/forgeframe@3.0.0/dist/forgeframe.js';

  const PaymentForm = create({
    tag: 'payment-form',
    url: 'https://pay.example.com/checkout',
    props: {
      amount: prop.number(),
      onSuccess: prop.function({ args: [prop.object({ transactionId: prop.string() })] }),
    },
  });

  await PaymentForm({
    amount: 99.99,
    onSuccess: (txn) => console.log('Payment complete:', txn),
  }).render('#payment');
</script>
```

On the host page:

```html
<p id="total"></p>
<button id="pay">Pay</button>

<script type="module">
  import { initHost, prop } from 'https://cdn.jsdelivr.net/npm/forgeframe@3.0.0/dist/forgeframe.js';

  const host = initHost({
    props: {
      amount: prop.number(),
      onSuccess: prop.function({ args: [prop.object({ transactionId: prop.string() })] }),
    },
    consumerOrigins: ['https://shop.example.com'],
  });

  if (host) {
    const props = await host.ready;

    document.getElementById('total').textContent = `$${props.amount}`;
    document.getElementById('pay').onclick = async () => {
      await props.onSuccess({ transactionId: 'TXN_123' });
      await host.close();
    };
  }
</script>
```

`forgeframe.js` imports a second file from the same folder. If you host it yourself, copy every `.js` file from `dist` and keep their names. A plain `import` has no integrity check, so host the files yourself or use the classic script when you need one.

## Give partners one script

If other companies embed your page, you can hide ForgeFrame from them. Put the component definition in a file of your own, bundle it with ForgeFrame, and give partners one script tag:

```javascript
// Bundle this file as a classic script and serve it from your site.
import { create, prop } from 'forgeframe';

window.PaymentForm = create({
  tag: 'payment-form',
  url: 'https://pay.example.com/checkout',
  props: {
    amount: prop.number(),
    onSuccess: prop.function({ args: [prop.object({ transactionId: prop.string() })] }),
  },
});
```

The partner's page then calls `PaymentForm({ ... }).render('#payment')`, and your definition stays in one place.
