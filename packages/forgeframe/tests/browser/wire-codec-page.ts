import { compareInPage, type Share } from "../../bench/wire-page.mjs";
import { current, reference } from "../wire-codec-versions";

/** The comparison as the browser spec's page loads it. */
export const run = (otherSite: Window, share: Share) =>
	compareInPage(reference, current, otherSite, share);
