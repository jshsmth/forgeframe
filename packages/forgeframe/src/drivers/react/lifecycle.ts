import type { Ref } from "react";
import type { ContextType } from "../../constants";
import { hasErrorCode } from "../../errors";
import type { ComponentInstance } from "../../types/runtime";
import { normalizeError } from "../../utils/error";
import { deactivatePropSyncState, type ReactPropSyncState } from "./prop-sync";

/**
 * The rendered ForgeFrame instance that `instanceRef` receives.
 *
 * @remarks
 * The wrapper owns rendering and prop synchronization, so the handle leaves
 * out `render()` and `updateProps()`. `close()` closes the instance through
 * the wrapper, which then calls `onClose` and clears `instanceRef`.
 *
 * @typeParam Exports - What the host exports, from the component's `exports`
 * schema
 *
 * @public
 */
export type ReactInstance<Exports = unknown> = Pick<
	ComponentInstance<Record<string, unknown>, Record<string, unknown>, Exports>,
	"uid" | "exports" | "event" | "close" | "focus" | "resize" | "show" | "hide"
>;

/**
 * Mount state the React wrapper owns across renders: the current mount's
 * sync state and where its instance handle is published.
 * @internal
 */
export interface ReactMountState {
	/** Sync state of the current mount; `null` before mounting and after cleanup. */
	syncState: ReactPropSyncState | null;
	/** The handle the target currently holds, or `null`. */
	published: ReactInstance | null;
	/** The latest `instanceRef` prop. */
	target: Ref<ReactInstance> | undefined;
	/** The cleanup a callback `target` returned for the published handle. */
	targetCleanup: (() => void) | undefined;
	/** The last mount that ended in the task that began it. */
	briefMount: BriefMount | null;
}

/** A mount that ended at once. StrictMode does that, and so can an app. */
interface BriefMount {
	context: ContextType | undefined;
	/** Whether the same wrapper mounted again at once, which only StrictMode does. */
	replayed: boolean;
}

/**
 * Whether an update failure only says that the render it was held behind
 * failed: the core rejects those with `CLOSED` and the render's failure as
 * `cause`. The render failure itself is reported, so this one is not.
 * @internal
 */
export function isHeldUpdateCancellation(
	state: ReactPropSyncState,
	error: Error,
): boolean {
	return (
		!state.rendered &&
		hasErrorCode(error, "CLOSED") &&
		error.cause !== undefined
	);
}

/** Creates the wrapper's mount state, with nothing mounted or published yet. @internal */
export function createMountState(
	target: Ref<ReactInstance> | undefined,
): ReactMountState {
	return {
		syncState: null,
		published: null,
		target,
		targetCleanup: undefined,
		briefMount: null,
	};
}

/** Creates isolated state for one mounted instance without performing lifecycle work. */
function createPropSyncState(
	instance: ComponentInstance,
	initialProps: Record<string, unknown>,
): ReactPropSyncState {
	return {
		instance,
		comparableProps: initialProps,
		failedProps: null,
		knownKeys: new Set(Object.keys(initialProps)),
		queue: [],
		rendered: false,
		draining: false,
		active: true,
	};
}

/**
 * Builds the narrow handle `instanceRef` receives. It reads `exports` live
 * and has no `render()` or `updateProps()`, which the wrapper owns.
 * @internal
 */
function createInstanceHandle(instance: ComponentInstance): ReactInstance {
	return Object.freeze({
		uid: instance.uid,
		get exports() {
			return instance.exports;
		},
		event: instance.event,
		close: () => instance.close(),
		focus: () => instance.focus(),
		resize: (dimensions) => instance.resize(dimensions),
		show: () => instance.show(),
		hide: () => instance.hide(),
	} satisfies ReactInstance);
}

/**
 * Writes a value to a ref object or callback ref. A callback's React 19
 * cleanup is returned so that it can run in place of a `null` call.
 * @internal
 */
export function assignRef<T>(
	target: Ref<T> | undefined,
	value: T | null,
): (() => void) | undefined {
	if (typeof target === "function") {
		const cleanup: unknown = target(value);
		return value !== null && typeof cleanup === "function"
			? (cleanup as () => void)
			: undefined;
	}
	if (target) target.current = value;
	return undefined;
}

/** Clears a ref, running a callback's cleanup instead of calling it with `null`. @internal */
function clearRef<T>(
	target: Ref<T> | undefined,
	cleanup: (() => void) | undefined,
): void {
	if (cleanup) cleanup();
	else assignRef(target, null);
}

/** Gives the target a handle; a throwing callback ref is logged like other callbacks. @internal */
function publishHandle(mount: ReactMountState, handle: ReactInstance): void {
	mount.published = handle;
	mount.targetCleanup = undefined;
	callReactCallback("instanceRef", () => {
		mount.targetCleanup = assignRef(mount.target, handle);
	});
}

/** Clears the target if it holds a handle. @internal */
function unpublishHandle(mount: ReactMountState): void {
	if (!mount.published) return;
	mount.published = null;
	const cleanup = mount.targetCleanup;
	mount.targetCleanup = undefined;
	callReactCallback("instanceRef", () => clearRef(mount.target, cleanup));
}

/**
 * Moves the published handle to a new `instanceRef`: the old ref is cleared
 * and the new one receives the handle, if an instance is rendered.
 * @internal
 */
export function retargetHandle(
	mount: ReactMountState,
	target: Ref<ReactInstance> | undefined,
): void {
	if (mount.target === target) return;
	const handle = mount.published;
	unpublishHandle(mount);
	mount.target = target;
	// Clearing the old ref can close the instance; the new ref then gets nothing.
	if (handle && mount.syncState?.active) publishHandle(mount, handle);
}

/**
 * Runs a wrapper callback, logging a throw or a rejected promise so lifecycle
 * work continues.
 * @internal
 */
export function callReactCallback(name: string, run: () => unknown): void {
	const log = (error: unknown) =>
		console.error(`Error in React ${name} callback:`, error);
	try {
		const result = run();
		if (
			result &&
			typeof result === "object" &&
			"catch" in result &&
			typeof result.catch === "function"
		) {
			(result as Promise<unknown>).catch(log);
		}
	} catch (error) {
		log(error);
	}
}

/**
 * Owns one mounted instance's subscriptions, handle and prop synchronization.
 *
 * @remarks
 * Render completion affects state only while this mount's sync state is
 * active: it publishes the handle, then calls `onRendered`. A close clears the
 * handle before `onClose`. Cleanup deactivates queued work before initiating
 * close, and React runs it before a replacement mounts.
 *
 * @returns Effect cleanup, or `undefined` after a reported construction failure.
 * @internal
 */
export function mountReactInstance(
	createInstance: (props: Record<string, unknown>) => ComponentInstance,
	initialProps: Record<string, unknown>,
	container: HTMLDivElement,
	context: ContextType | undefined,
	mount: ReactMountState,
	observers: {
		onRendered: () => unknown;
		onClose: () => void | Promise<void>;
		onError: (error: Error) => void;
		setError: (error: Error) => void;
	},
): (() => void) | undefined {
	const { briefMount } = mount;
	if (briefMount && briefMount.context === context) briefMount.replayed = true;
	let instance: ComponentInstance;
	try {
		instance = createInstance(initialProps);
	} catch (err) {
		const constructionError = normalizeError(err);
		observers.setError(constructionError);
		observers.onError(constructionError);
		return;
	}
	const syncState = createPropSyncState(instance, initialProps);
	const handle = createInstanceHandle(instance);
	mount.syncState = syncState;

	let opened = false;
	queueMicrotask(() => {
		opened = true;
	});
	const unsubscribeClose = instance.event.once("close", () => {
		deactivatePropSyncState(syncState);
		unpublishHandle(mount);
		return observers.onClose();
	});
	// A failed render can also arrive on the `error` event; report it once.
	const reported = new WeakSet<Error>();
	const unsubscribeError = instance.event.on("error", (err: Error) => {
		reported.add(err);
		observers.onError(err);
	});

	instance.render(container, context).then(
		() => {
			if (!syncState.active) return;
			syncState.rendered = true;
			publishHandle(mount, handle);
			callReactCallback("onRendered", observers.onRendered);
		},
		(err: Error) => {
			if (!syncState.active) return;
			deactivatePropSyncState(syncState);
			observers.setError(err);
			if (!reported.has(err)) observers.onError(err);
		},
	);

	return () => {
		deactivatePropSyncState(syncState);
		if (!opened) {
			// StrictMode mounts, unmounts and mounts again in one task. The instance
			// that it throws away closes nothing the app has seen open, so nobody
			// hears of it. An app that really unmounts at once hears of the close, but
			// only the end of the task tells the two apart.
			unsubscribeClose();
			const ended: BriefMount = { context, replayed: false };
			mount.briefMount = ended;
			queueMicrotask(() => {
				if (!ended.replayed) callReactCallback("onClose", observers.onClose);
			});
		}
		instance.close().catch(() => undefined);
		unsubscribeClose();
		unsubscribeError();
		unpublishHandle(mount);
		mount.syncState = null;
	};
}
