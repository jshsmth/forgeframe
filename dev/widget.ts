import { initHost } from "forgeframe";
import { element, PAGE_ORIGIN, widgetProps } from "./shared.ts";

const host = initHost({ props: widgetProps, consumerOrigins: [PAGE_ORIGIN] });
const greeting = element("greeting", HTMLParagraphElement);

if (host) {
	const greet = ({ name }: { name: string }) => {
		greeting.textContent = `Hello, ${name}`;
	};
	host.onProps(greet);
	const props = await host.ready;
	greet(props);

	element("reply", HTMLButtonElement).onclick = async () => {
		greeting.textContent = await props.onReply(`Hi from ${props.name}`);
	};
	element("close", HTMLButtonElement).onclick = () => void host.close();
}
