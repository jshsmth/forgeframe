import { CONTEXT, PROTOCOL_VERSION } from "@/constants";
import { HostComponent } from "@/core/host/component";
import type { HostPropDefinitions } from "@/core/host/types";
import { prop } from "@/props/prop";
import type { WindowNamePayload } from "@/window/types";

/** Builds current-protocol channel metadata for a host window. */
export function createPayload(
	overrides: Partial<WindowNamePayload> = {},
): WindowNamePayload {
	return {
		uid: "host-uid",
		tag: "host-component",
		protocolVersion: PROTOCOL_VERSION,
		context: CONTEXT.IFRAME,
		consumerDomain: "https://consumer.example.com",
		...overrides,
	};
}

/** Creates a host that defers INIT, connected to `consumerWindow`. */
export function createHost({
	consumerWindow = window,
	propDefinitions = { amount: prop.any() },
}: {
	consumerWindow?: Window;
	propDefinitions?: HostPropDefinitions<Record<string, unknown>>;
} = {}): HostComponent<Record<string, unknown>> {
	return new HostComponent(createPayload(), {
		props: propDefinitions,
		consumerOrigins: "*",
		consumerWindow,
		autoInit: false,
	});
}
