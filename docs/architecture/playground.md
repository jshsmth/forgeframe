---
name: architecture/playground
title: Playground
desc: The company payment demo and the diagnostic playground.
tags: []
sources: []
created: 2026-10-01T01:55:30Z
updated: 2026-12-28T09:28:26Z
---

# Playground

## Company demo

The consumer's `/company` route is a fictional Pip Veterinary invoice portal. The host's `/payment.html` entry is the fictional Harbor Pay provider. All payment processing and seed data are fictional, and reset without persistence.

The shared [payment contract](../../packages/playground/payment/contract.ts) defines the invoice data, the simulated outcome, and the readiness and result callbacks. Its amount schema requires nonnegative safe-integer AUD cents. The consumer checks it at admission, and the host checks it at initialization and on updates, so a custom consumer that validates more loosely is still rejected.

The consumer restricts the provider origin. The provider starts with the tag-agnostic `initHost({ props, consumerOrigins })` form and the shared definitions, so its bundle omits the consumer runtime, and it reads props from `ready`. Only the browser tests set a build-time define that exposes those props on a namespaced test global; production builds drop it.

### Payment rules

The consumer owns invoice selection, session identity, payment receipts, and reset. The provider owns card inputs, form validation, a short simulated processing delay, and decline/retry state. Only receipt metadata crosses back to the merchant.

- **Outcomes.** With the decline outcome, the first attempt leaves the invoice unpaid; a retry approves in the same provider window.
- **Merchant acceptance.** Callback arguments are treated as unknown. The merchant validates the discriminator and every receipt field (safe-integer cents, a valid ISO timestamp, four masked digits), matches the invoice and amount, then commits its own snapshot. Malformed results leave the invoice unpaid and allow a valid retry. These rules live in the browser-independent `consumer/company-demo/acceptance.ts`.
- **Provider acknowledgement.** The provider treats callback return values as unknown. It requires the invoice from its submitted result and the matching status: `declined` before showing retry feedback, or `recorded` before marking approval and closing. A malformed or mismatched acknowledgement leaves the payment window open with recovery guidance.
- **Provider rules.** Outcome, card-number, and acknowledgement rules live in `payment/simulation.ts`. The provider passes clock and randomness observations into receipt construction.
- **Cancellation.** The `close` event marks an unpaid session cancelled, and `closed` releases the merchant UI after cleanup. Callbacks from cancelled or replaced sessions cannot commit a payment.
- **Focus.** Native dialogs confine modal focus; the provider handles Escape for focused iframe inputs.

Application entry points compose these rules with DOM presentation and ForgeFrame calls.

### Technical view

Experience and Technical are presentation modes of the same consumer application. The Technical panel observes callback call sites and local return values; it opens no separate communication channel.

Its five-step guide records what actually happened for each invoice: the props provided, the readiness callback, the result, the local acknowledgement return, and the window closing. It shows the payment outcome separately from the window lifecycle.

Source tabs lazily import the authored consumer, host, shared contract, and both rule modules when Technical is first opened; their TSDoc explains the integration boundaries. A source-loading failure never blocks payment. Browsers cache failed module imports, so the recovery guidance asks for a page refresh and warns that refreshing resets the sample invoices.

### Builds

Consumer builds generate static entry pages for `/company` and the test routes. Host builds include the payment entry separately from the diagnostic host. `VITE_HOST_URL` sets the host address, which `consumer/host-url.ts` otherwise takes from the page's scheme and port 5174; `VITE_CONSUMER_URL` sets the consumer that both hosts allow. The diagnostic host also allows its own origin, for nested components.

## Diagnostic playground

Host displays and consumer logs build dynamic content with DOM text properties, keeping peer-controlled strings out of HTML parsing. Static layouts and controls are authored markup.
