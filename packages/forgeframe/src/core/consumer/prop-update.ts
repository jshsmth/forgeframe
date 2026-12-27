/**
 * Selects the keys an update must normalize: every defined key while a
 * construction failure is pending, otherwise only the patched keys.
 * @internal
 */
export function selectNormalizationKeys(
	patch: Record<string, unknown>,
	hasPendingNormalizationError: boolean,
): ReadonlySet<string> | undefined {
	return hasPendingNormalizationError ? undefined : new Set(Object.keys(patch));
}

/**
 * Selects defined own inputs for schema revalidation, skipping keys that the
 * current update has just normalized.
 * @internal
 */
export function definedInputKeys(
	props: Record<string, unknown>,
	excluded?: ReadonlySet<string>,
): Set<string> {
	return new Set(
		Object.keys(props).filter(
			(key) => props[key] !== undefined && !excluded?.has(key),
		),
	);
}

/**
 * Chooses the origin an update is delivered to: the host's verified or opened
 * origin once rendered, otherwise the origin of the URL the update resolves.
 * Teardown clears both origins only once the instance is closing, which the
 * caller checks first, so the update rejects as closed.
 * @internal
 */
export function selectUpdateDeliveryOrigin(
	rendered: boolean,
	hostOrigin: string | null,
	nextUrlOrigin: string,
): string {
	return (rendered && hostOrigin) || nextUrlOrigin;
}
