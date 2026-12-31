/**
 * @packageDocumentation
 * The entry of the classic script, which sets `window.ForgeFrame`.
 *
 * @remarks
 * Its `prop` is a plain object: a script is loaded whole, so it would only pay
 * for the namespace that lets a bundler leave builders out.
 */

import { prop as builders } from "./props/prop";

export * from "./index";
/** The members of {@link builders}, in an object. @internal */
export const prop: typeof builders = { ...builders };
