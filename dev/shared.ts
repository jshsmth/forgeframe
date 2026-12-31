import { prop } from "forgeframe";

/** The page and the widget use different ports, so the browser treats them as separate origins. */
export const PAGE_ORIGIN = "http://localhost:5173";
export const WIDGET_ORIGIN = "http://localhost:5174";

/** The props both sides use. Change them to try something out. */
export const widgetProps = {
	name: prop.string(),
	onReply: prop.function({ args: [prop.string()], returns: prop.string() }),
};

/** Finds an element by ID, or fails so that a typo is noticed. */
export function element<T extends HTMLElement>(
	id: string,
	type: new () => T,
): T {
	const found = document.getElementById(id);
	if (!(found instanceof type)) throw new Error(`Missing #${id}`);
	return found;
}
