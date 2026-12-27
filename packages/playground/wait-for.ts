/** Polls `read` until it returns a truthy value, and resolves with that value. */
export async function waitFor<T>(read: () => T, timeoutMs = 4000): Promise<T> {
	const startedAt = Date.now();
	while (Date.now() - startedAt < timeoutMs) {
		const value = read();
		if (value) return value;
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	throw new Error(`Timed out after ${timeoutMs}ms`);
}
