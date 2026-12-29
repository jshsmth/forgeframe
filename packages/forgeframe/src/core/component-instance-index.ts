/**
 * @packageDocumentation
 * Internal active component instance index.
 *
 * @remarks
 * This module tracks active component instances by UID, each with its
 * component tag, for peer lookups and `closeAll()`. It is the only such index.
 */

import type { ComponentInstance, PeersOption } from "../types/runtime";

/** Internal accessors the index requires in addition to the public instance API. @internal */
export interface IndexedInstanceAccess {
	/** Browser-verified origin of the connected host window, if any. */
	getVerifiedHostOrigin(): string | null;
	/** Origin the instance opened its host at, before verification. */
	getOpenedHostOrigin(): string | null;
	/** The component's `peers` option: whether, and to whom, this instance is listed. */
	getPeers(): PeersOption;
}

export type IndexedComponentInstance = ComponentInstance &
	IndexedInstanceAccess;

const indexedInstances = new Map<
	string,
	{ tag: string; instance: IndexedComponentInstance }
>();

/**
 * Adds an instance to the internal lookup index.
 * @internal
 */
export function indexComponentInstance(
	tag: string,
	instance: IndexedComponentInstance,
): void {
	indexedInstances.set(instance.uid, { tag, instance });
}

/**
 * Removes an instance from the internal lookup index.
 * @internal
 */
export function removeIndexedComponentInstance(uid: string): void {
	indexedInstances.delete(uid);
}

/**
 * Clears all active indexed instances.
 * @internal
 */
export function clearIndexedInstances(): void {
	indexedInstances.clear();
}

/**
 * Returns active instances for a specific component tag.
 * @internal
 */
export function getComponentInstancesByTag(
	tag: string,
): IndexedComponentInstance[] {
	return getIndexedComponentInstances()
		.filter((indexed) => indexed.tag === tag)
		.map(({ instance }) => instance);
}

/**
 * Returns all active indexed instances across tags.
 * @internal
 */
export function getIndexedComponentInstances(): Array<{
	tag: string;
	instance: IndexedComponentInstance;
}> {
	return Array.from(indexedInstances.values());
}
