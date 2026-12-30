/** Sends a value through every place where one can cross to the other window. */
import { create, prop } from "@/index";
import { createIframeIntegrationHarness } from "./helpers";

type Echo = (value: unknown) => Promise<unknown>;

/** Every place, as {@link connectPlaces} names them. */
export const PLACES = [
	"a prop",
	"an export",
	"a callback's argument and result",
	"a checked callback's argument and result",
	"an exported method's argument and result",
] as const;

/**
 * Renders a component. Each function sends a value, and resolves to what
 * arrived: one entry, or two where the other window sends it back.
 */
export async function connectPlaces() {
	const definitions = {
		value: prop.any().optional(),
		echo: prop.function.unchecked<(value: unknown) => unknown>(),
		checkedEcho: prop.function({
			args: [prop.any()],
			returns: prop.any(),
		}),
	};
	const harness = createIframeIntegrationHarness();
	const received: unknown[] = [];
	const echo = (value: unknown) => {
		received.push(value);
		return value;
	};
	const instance = create({
		tag: "value-places",
		url: "https://host.example.com/widget",
		props: definitions,
	})({
		echo,
		checkedEcho: echo as never,
	});
	const { host, hostProps } = await harness.renderHost(instance, definitions);
	await host.export({ echo });
	const call = (run: Echo) => async (value: unknown) => {
		const result = await run(value);
		return [received.at(-1), result];
	};
	const exported = instance.exports as unknown as { echo: Echo };
	return {
		"a prop": async (value: unknown) => {
			await instance.updateProps({ value: value as object });
			return [hostProps.value];
		},
		"an export": async (value: unknown) => {
			await host.export({ value, echo });
			return [(instance.exports as unknown as { value: unknown }).value];
		},
		"a callback's argument and result": call(hostProps.echo as Echo),
		"a checked callback's argument and result": call(
			hostProps.checkedEcho as Echo,
		),
		"an exported method's argument and result": call(exported.echo),
	};
}
