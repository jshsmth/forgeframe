/** The part of Prism's global, loaded from its CDN, that the playground uses. */
declare const Prism: {
	highlightElement: (element: Element) => void;
};

const PRISM_URL = "https://cdnjs.cloudflare.com/ajax/libs/prism/1.30.0";

function loadScript(path: string): Promise<void> {
	return new Promise((resolve, reject) => {
		const script = document.createElement("script");
		script.src = `${PRISM_URL}/${path}`;
		script.addEventListener("load", () => resolve());
		script.addEventListener("error", () =>
			reject(new Error(`Could not load ${script.src}`)),
		);
		document.head.append(script);
	});
}

/** Highlights a code element, or leaves it plain until Prism has loaded. */
export function highlightCode(element: Element): void {
	if (typeof Prism !== "undefined") Prism.highlightElement(element);
}

/**
 * Loads Prism without holding up the page, then highlights `element`. The
 * TypeScript grammar needs the core, so it loads second. The code stays plain
 * when the CDN is unavailable.
 */
export async function loadSyntaxHighlighting(element: Element): Promise<void> {
	const theme = document.createElement("link");
	theme.rel = "stylesheet";
	theme.href = `${PRISM_URL}/themes/prism.min.css`;
	// Before the page's own styles, which override parts of the theme.
	document.head.prepend(theme);
	try {
		await loadScript("prism.min.js");
		await loadScript("components/prism-typescript.min.js");
	} catch (error) {
		console.warn("Syntax highlighting is unavailable.", error);
		return;
	}
	highlightCode(element);
}
