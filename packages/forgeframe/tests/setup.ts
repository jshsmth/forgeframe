import { vi } from "vitest";

// Workers are reused across files (`isolate: false`), so give each file a new
// window and unevaluated source modules: no DOM state, listeners, registries
// or other module state carry over from the file before.
await globalThis.resetJsdomWindow?.();
vi.resetModules();

// Every render that reaches a host waits out the loading fades. Skipping that
// wait keeps the suite fast; tests of the fades themselves restore the shipped
// duration with `vi.unmock("@/render/fade-duration")`.
vi.mock("@/render/fade-duration", () => ({ FADE_DURATION_MS: 0 }));
