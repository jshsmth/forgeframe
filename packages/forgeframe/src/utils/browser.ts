export function hasBrowserWindow(): boolean {
	return (
		typeof window !== "undefined" && typeof window.location !== "undefined"
	);
}
