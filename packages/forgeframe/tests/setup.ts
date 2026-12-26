import { vi } from "vitest";

// Every render that reaches a host waits out the loading fades. Skipping that
// wait keeps the suite fast; tests of the fades themselves restore the shipped
// duration with `vi.unmock("@/render/fade-duration")`.
vi.mock("@/render/fade-duration", () => ({ FADE_DURATION_MS: 0 }));
