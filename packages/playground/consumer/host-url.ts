/** The diagnostic host's address, on the page's own scheme unless configured. */
export const HOST_URL: string =
	import.meta.env.VITE_HOST_URL || `${location.protocol}//localhost:5174/`;
