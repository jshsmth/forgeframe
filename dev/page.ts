import { create } from "forgeframe";
import { element, WIDGET_ORIGIN, widgetProps } from "./shared.ts";

const Widget = create({
	tag: "dev-widget",
	url: `${WIDGET_ORIGIN}/widget.html`,
	props: widgetProps,
	dimensions: { width: 420, height: 160 },
});

const name = element("name", HTMLInputElement);
const output = element("log", HTMLPreElement);
let widget: ReturnType<typeof Widget> | undefined;

function log(message: string): void {
	output.append(`${message}\n`);
}

async function open(context: "iframe" | "popup"): Promise<void> {
	await widget?.close();
	const next = Widget({
		name: name.value,
		onReply: (message) => {
			log(`onReply: ${message}`);
			return "Thanks from the page";
		},
	});
	widget = next;
	for (const event of ["rendered", "props", "closed"] as const) {
		next.event.on(event, () => log(event));
	}
	try {
		await next.render("#mount", context);
	} catch (error) {
		log(String(error));
		await next.close();
	}
}

element("iframe", HTMLButtonElement).onclick = () => void open("iframe");
element("popup", HTMLButtonElement).onclick = () => void open("popup");
element("close", HTMLButtonElement).onclick = () => void widget?.close();
name.oninput = () => {
	widget
		?.updateProps({ name: name.value })
		.catch((error: unknown) => log(String(error)));
};
