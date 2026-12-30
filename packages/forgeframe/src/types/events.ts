import type { RemoteValue } from "./runtime";
import type { Dimensions } from "./utility";

/**
 * Handler function for component events.
 *
 * @typeParam T - The type of data passed to the handler
 *
 * @public
 */
export type EventHandler<T = unknown> = (data: T) => void | Promise<void>;

/**
 * Subscribe-only view of a typed event map.
 *
 * @typeParam Events - Maps each event name to its payload type
 *
 * @remarks
 * Handlers run synchronously in registration order. A handler registered
 * twice for the same event keeps its first registration. Handlers added
 * during an emission wait for the next one, and handlers removed before
 * their turn are skipped. Thrown errors and rejected promises are logged.
 * An unsubscribe function removes only the registration it created, and
 * also cancels a pending `once`.
 *
 * Subscribing to a name outside the event map throws a `ForgeFrameError`
 * with code `VALIDATION`.
 *
 * @public
 */
export interface EventSubscriber<Events extends object> {
	/**
	 * Subscribes to every emission of an event.
	 *
	 * @param event - Event name to listen for
	 * @param handler - Handler that receives the event's payload
	 * @returns A function that removes this registration
	 */
	on<K extends keyof Events>(
		event: K,
		handler: EventHandler<Events[K]>,
	): () => void;

	/**
	 * Subscribes to the next emission of an event.
	 *
	 * @param event - Event name to listen for
	 * @param handler - Handler that receives the event's payload
	 * @returns A function that removes this registration before it fires
	 */
	once<K extends keyof Events>(
		event: K,
		handler: EventHandler<Events[K]>,
	): () => void;
}

/**
 * Names of the lifecycle events a consumer instance emits.
 *
 * @example
 * ```typescript
 * instance.event.on('rendered', () => {
 *   console.log('Component is ready!');
 * });
 * ```
 *
 * @public
 */
export type EventType = keyof ComponentEvents;

/**
 * Lifecycle events of a consumer instance, with their payloads.
 *
 * @typeParam P - The props type for the component
 * @typeParam Exports - The type of exports from the host, from the `exports` schema
 *
 * @remarks
 * Subscribe with `instance.event.on(name, handler)`.
 *
 * @public
 */
export interface ComponentEvents<
	P = Record<string, unknown>,
	Exports = unknown,
> {
	/**
	 * Rendering started. Fires once per render attempt, after props are
	 * validated and the container is resolved, and before any iframe, popup
	 * or placeholder exists. Calling `close()` here stops the render.
	 */
	render: undefined;
	/**
	 * ForgeFrame is about to show the loading content. Fires after `render`,
	 * before any template runs, also when no template shows anything.
	 */
	prerender: undefined;
	/**
	 * The loading content is in place: next to the iframe, or in the popup
	 * window. The host page is requested only after this, except by WebKit, which
	 * opens a popup at its page. Calling `close()` here stops the render. It does
	 * not fire when a template throws or the popup is blocked.
	 */
	prerendered: undefined;
	/**
	 * The host initialized and the component is visible. The render has already
	 * succeeded, so a listener may call `close()`. Code awaiting `render()`
	 * continues just after.
	 */
	rendered: undefined;
	/**
	 * Closing started, from `close()`, the host's `close()`, or the user
	 * closing the popup. It does not fire when a failed render tears the
	 * instance down.
	 */
	close: undefined;
	/**
	 * Teardown finished. Always the last event; ForgeFrame removes every
	 * listener afterwards.
	 */
	closed: undefined;
	/**
	 * The handshake failed, a reloaded host rejected the props, an export failed
	 * the `exports` schema, or the host called `host.reportError()`. Other render
	 * failures only reject `render()`.
	 */
	error: Error;
	/**
	 * A props update was committed and, when a host is connected,
	 * acknowledged by it.
	 */
	props: P;
	/** A resize from the consumer or the host was applied. */
	resize: Dimensions;
	/** A focus request was applied to a mounted iframe or an open popup. */
	focus: undefined;
	/**
	 * The host exported values with `host.export()`. `instance.exports`
	 * already holds them.
	 */
	exports: RemoteValue<Exports>;
	/**
	 * The browser is keeping the page, with this iframe, for the Back button.
	 * Only short synchronous work is certain to finish. The browser can still
	 * discard the page, so `restored` may never follow. Popup instances do not
	 * emit it: their popup closes when its page is left.
	 */
	cached: undefined;
	/** The browser showed the kept page again, for example after Back. */
	restored: PageRestored;
}

/**
 * Payload of the `restored` event of instances and hosts.
 *
 * @public
 */
export interface PageRestored {
	/** How long the browser kept the page, in milliseconds. */
	cachedMs: number;
}

/**
 * Events of a running host, with their payloads.
 *
 * @remarks
 * Subscribe with `host.on(name, handler)` on the object `initHost()` returns.
 *
 * @public
 */
export interface HostEvents {
	/**
	 * Props were rejected, start-up failed, or INIT could not be delivered.
	 * A wrapped failure keeps the original error on `cause`.
	 */
	error: Error;
	/**
	 * The browser is keeping the page around this iframe for the Back button.
	 * Only short synchronous work is certain to finish, and `restored` may never
	 * follow. A host in a popup does not emit it.
	 */
	cached: undefined;
	/**
	 * The browser showed the kept page again, for example after Back. The iframe
	 * has the state it was left with, so refresh what may be out of date.
	 */
	restored: PageRestored;
}
