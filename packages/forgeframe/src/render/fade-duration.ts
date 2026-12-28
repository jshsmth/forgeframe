/**
 * How long each fade of the prerender swap lasts by default, in milliseconds.
 *
 * @remarks
 * It has its own module so the test setup can replace it: the unit and
 * integration suites render hundreds of components, and each one would
 * otherwise wait out both fades in real time.
 *
 * @internal
 */
export const FADE_DURATION_MS = 50;
