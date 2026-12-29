/**
 * @packageDocumentation
 * Bounded cache insertion shared by the bridge and origin patterns.
 */

/**
 * Sets an entry as the map's newest. Map order is insertion order, so removing
 * and re-adding a key moves it to the newest end, and a full map drops its
 * first, oldest, entry.
 * @internal
 */
export function setBounded<K, V>(
	map: Map<K, V>,
	key: K,
	value: V,
	limit: number,
): void {
	map.delete(key);
	if (map.size >= limit) {
		const oldestKey = map.keys().next().value;
		if (oldestKey !== undefined) map.delete(oldestKey);
	}
	map.set(key, value);
}
