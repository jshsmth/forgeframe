---
name: callables/render
title: Render callables
desc: Deliberately mixed helpers and boundary tests for render/.
tags: []
sources: []
created: 2026-10-27T21:30:00Z
updated: 2026-12-29T08:06:17Z
---

# Render callables

Covers `render/`. The [consumer page](consumer.md) covers the renderer that calls it. [Render and verified bootstrap](../architecture/render-bootstrap.md) holds the rules that span files, and browser quirks are in the TSDoc of the function that handles them. The [index](_index.md) defines *mixed* and lists the test groups.

## Deliberately mixed

| Function | Why it is not split |
| --- | --- |
| `watchPopupClose`: `poll` | A poll either reports the close or schedules the next poll. Both act on the one timer. |
| `watchPopupClose`: `reportIfClosed` | The poll and the `focus` listener share this check. It must stop watching before it reports, so a close is reported once. |
| `applyDimensions` | The two guards belong beside the style writes they protect. The conversion is already separate. |

## Tests

Run the [render](_index.md#evidence-render) group, and these suites as well:

| Module | Run |
| --- | --- |
| `render/iframe-configuration.ts` | [render](_index.md#evidence-render), [iframe-configuration.test](../../packages/forgeframe/tests/unit/iframe-configuration.test.ts) |
| `render/popup-layout.ts` | [render](_index.md#evidence-render), [popup-layout.test](../../packages/forgeframe/tests/unit/popup-layout.test.ts) |
