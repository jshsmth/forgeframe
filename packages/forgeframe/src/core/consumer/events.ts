/**
 * @packageDocumentation
 * Consumer lifecycle event names.
 *
 * @remarks
 * Defines which names `instance.event` accepts and how removed v1 names are
 * reported, so JavaScript callers learn the replacement instead of waiting
 * for an event that never fires.
 */

import { EVENT } from "../../constants";
import type { EventType } from "../../types/events";

/** Names `instance.event.on()` and `once()` accept. @internal */
export const CONSUMER_EVENT_NAMES: ReadonlySet<string> = new Set([
	EVENT.RENDER,
	EVENT.PRERENDER,
	EVENT.PRERENDERED,
	EVENT.RENDERED,
	EVENT.ERROR,
	EVENT.CLOSE,
	EVENT.CLOSED,
	EVENT.PROPS,
	EVENT.RESIZE,
	EVENT.FOCUS,
	EVENT.EXPORTS,
	EVENT.CACHED,
	EVENT.RESTORED,
] satisfies EventType[]);

/**
 * Removed v1 event names and the events that replace them. In v1, `display`
 * followed `rendered`; in zoid it means what `prerendered` says here.
 */
const REMOVED_CONSUMER_EVENTS: Readonly<Record<string, string>> = {
	display: EVENT.RENDERED,
	destroy: EVENT.CLOSED,
};

/**
 * Describes a name outside the consumer event map, naming the replacement of
 * a removed event.
 * @internal
 */
export function describeUnknownConsumerEvent(event: string): string {
	const replacement = Object.hasOwn(REMOVED_CONSUMER_EVENTS, event)
		? REMOVED_CONSUMER_EVENTS[event]
		: undefined;
	if (replacement) {
		return `The "${event}" event was removed in ForgeFrame 2; subscribe to "${replacement}" instead`;
	}
	return `Unknown component event "${event}". Supported events: ${[...CONSUMER_EVENT_NAMES].join(", ")}`;
}
