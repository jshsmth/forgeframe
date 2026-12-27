import type { ComponentInstance } from "forgeframe";
import {
	create,
	type PropSchema,
	type PropsDefinition,
	prop,
} from "forgeframe";
import { requireValue } from "../require-value";
import { getComponentDimensions } from "./config";
import { updateConfigurationStatus } from "./configuration-status";
import { elements } from "./elements";
import { log, setButtonsEnabled, setStatus } from "./logger";
import { renderPropsBar, validatePropInput } from "./props-bar";
import {
	currentConfig,
	currentContext,
	currentIframeStyle,
	currentPropValues,
	instance,
	recordRunningConfiguration,
	setInstance,
	setPropValue,
} from "./state";
import type { DynamicProps, PlaygroundConfig, PropDefinition } from "./types";

let componentSequence = 0;
let modalBody: HTMLElement | null = null;

function createPropSchema(definition: PropDefinition): PropSchema<unknown> {
	const { type, required, default: defaultValue } = definition;

	let schema: PropSchema<unknown>;

	switch (type.toUpperCase()) {
		case "NUMBER":
			schema = prop.number();
			break;
		case "BOOLEAN":
			schema = prop.boolean();
			break;
		case "FUNCTION":
			schema = prop.function();
			break;
		case "ARRAY":
			schema = prop.array(prop.any());
			break;
		case "OBJECT":
			// The editor does not know the object's shape.
			schema = prop.any<Record<string, unknown>>();
			break;
		default:
			schema = prop.string();
			break;
	}

	if (defaultValue !== undefined) {
		schema = schema.default(defaultValue);
	}

	if (!required) {
		schema = schema.optional();
	}

	return schema;
}

/**
 * Builds the editor's definitions at runtime. Typing the map as
 * `PropsDefinition<DynamicProps>` lets `create()` infer `DynamicProps`.
 */
function buildPropsSchema(
	config: PlaygroundConfig,
): PropsDefinition<DynamicProps> {
	const schema: Record<string, PropSchema<unknown>> = {};

	for (const [key, def] of Object.entries(config.props || {})) {
		schema[key] = createPropSchema(def);
	}

	return {
		...schema,
		onGreet: prop.function<(message: string) => void>().optional(),
	};
}

export function createModalTemplate(config: PlaygroundConfig) {
	const ms = config.modalStyle || {};
	const modalWidth = ms.width || 500;
	const modalHeight = ms.height || 400;

	return create({
		tag: `${config.tag}-modal-${++componentSequence}`,
		url: config.url,
		dimensions: { width: modalWidth, height: modalHeight },
		style: {
			border: "none",
			borderRadius: `0 0 ${ms.borderRadius || "8px"} ${ms.borderRadius || "8px"}`,
			...config.style,
		},
		containerTemplate: ({ doc, frame, prerenderFrame, close, uid }) => {
			const overlay = doc.createElement("div");
			overlay.id = `forgeframe-modal-${uid}`;
			Object.assign(overlay.style, {
				position: "fixed",
				top: "0",
				left: "0",
				right: "0",
				bottom: "0",
				background: ms.overlayBackground || "rgba(0, 0, 0, 0.5)",
				display: "flex",
				alignItems: "center",
				justifyContent: "center",
				zIndex: "10000",
			});

			overlay.addEventListener("click", (e) => {
				if (e.target === overlay) close();
			});

			const modal = doc.createElement("div");
			Object.assign(modal.style, {
				background: ms.boxBackground || "#fff",
				borderRadius: ms.borderRadius || "8px",
				boxShadow: ms.boxShadow || "0 20px 60px rgba(0, 0, 0, 0.3)",
				overflow: "hidden",
				border: `1px solid ${ms.borderColor || "#e0e0e0"}`,
			});

			const header = doc.createElement("div");
			Object.assign(header.style, {
				display: "flex",
				justifyContent: "space-between",
				alignItems: "center",
				padding: "0.75rem 1rem",
				background: ms.headerBackground || "#fafafa",
				borderBottom: `1px solid ${ms.borderColor || "#eee"}`,
			});

			const title = doc.createElement("span");
			title.textContent = "ForgeFrame Component";
			Object.assign(title.style, {
				fontSize: "0.875rem",
				color: ms.headerColor || "#333",
				fontWeight: "500",
			});

			const closeBtn = doc.createElement("button");
			closeBtn.innerHTML = "&times;";
			Object.assign(closeBtn.style, {
				background: "none",
				border: "none",
				fontSize: "1.5rem",
				cursor: "pointer",
				color: "#888",
				padding: "0",
				lineHeight: "1",
			});
			closeBtn.addEventListener("click", () => close());

			header.appendChild(title);
			header.appendChild(closeBtn);

			const body = doc.createElement("div");
			Object.assign(body.style, {
				width: `${modalWidth}px`,
				height: `${modalHeight}px`,
				position: "relative",
			});

			if (prerenderFrame) body.appendChild(prerenderFrame);
			if (frame) body.appendChild(frame);

			modal.appendChild(header);
			modal.appendChild(body);
			overlay.appendChild(modal);

			modalBody = body;
			return overlay;
		},
		props: buildPropsSchema(config),
	});
}

export function createComponent(
	config: PlaygroundConfig,
	context: "iframe" | "popup" = "iframe",
) {
	const dimensions = getComponentDimensions(config, context);

	return create({
		// A repeated tag would be a registration conflict.
		tag: `${config.tag}-${++componentSequence}`,
		url: config.url,
		style: config.style as Record<string, string>,
		props: buildPropsSchema(config),
		...(dimensions === undefined ? {} : { dimensions }),
	});
}

export async function renderComponent() {
	if (instance) {
		log("Component already rendered", "info");
		return;
	}

	const config = currentConfig;
	const context = currentContext;
	const iframeStyle = currentIframeStyle;

	const modeLabel = context === "popup" ? "popup" : `iframe (${iframeStyle})`;

	log(`Rendering as ${modeLabel}...`, "info");
	setStatus("Rendering...", "idle");

	const attempt = {
		instance: null as ComponentInstance<DynamicProps> | null,
		ended: null as "closed" | "failed" | null,
	};
	try {
		// Validate every editor value before changing the shared snapshot.
		const inputs = Array.from(
			elements.propsBar.querySelectorAll<HTMLInputElement>("input[data-prop]"),
		);
		const values = inputs.map((input) => {
			const name = requireValue(input.dataset.prop);
			const type = (config.props?.[name]?.type ?? "").toLowerCase();
			return [
				name,
				validatePropInput(input, type, currentPropValues[name]),
			] as const;
		});
		for (const [name, value] of values) setPropValue(name, value);
		// Use modal template only for iframe context with modal style
		const useModal = context === "iframe" && iframeStyle === "modal";
		const Component = useModal
			? createModalTemplate(config)
			: createComponent(config, context);

		const props: DynamicProps = {
			...currentPropValues,
			onGreet: (message: string) => {
				log(`Host says: ${message}`, "success");
			},
		};

		const newInstance = Component(props);
		attempt.instance = newInstance;
		setInstance(newInstance);

		newInstance.event.on("rendered", () => {
			log("Event: rendered", "success");
		});
		newInstance.event.on("closed", () => {
			log("Event: closed", "info");
		});
		// Reset when closing starts, so Render works again without waiting for teardown.
		newInstance.event.on("close", () => {
			log("Event: close", "info");
			if (attempt.ended === "failed") return;
			attempt.ended = "closed";
			setInstance(null);
			renderPropsBar(config);
			setStatus("Closed", "idle");
			setButtonsEnabled(false);
		});
		newInstance.event.on("error", (err) => {
			log(`Event: error - ${err.message}`, "error");
		});
		newInstance.event.on("resize", (dims) => {
			log(`Event: resize - ${JSON.stringify(dims)}`, "info");
			// Also resize the modal body container if in modal mode
			if (useModal && modalBody) {
				const { width, height } = dims;
				if (width !== undefined) {
					modalBody.style.width =
						typeof width === "number" ? `${width}px` : width;
				}
				if (height !== undefined) {
					modalBody.style.height =
						typeof height === "number" ? `${height}px` : height;
				}
			}
		});
		newInstance.event.on("focus", () => {
			log("Event: focus", "info");
		});

		const container = useModal ? document.body : "#component-container";

		await newInstance.render(container, context);
		recordRunningConfiguration(
			context,
			iframeStyle,
			Object.fromEntries(values),
		);

		setStatus("Rendered", "rendered");
		setButtonsEnabled(true);
		renderPropsBar(config);
		log(`Component rendered successfully (${modeLabel})`, "success");
	} catch (err) {
		// Closing while loading rejects the render, and the close listener has
		// already reset the page.
		if (attempt.ended === "closed") return;
		attempt.ended = "failed";
		log(`Render failed: ${err}`, "error");
		setStatus("Failed", "error");
		setInstance(null);
		updateConfigurationStatus();
		elements.propsBar
			.querySelector<HTMLInputElement>("[aria-invalid='true']")
			?.focus();
		// A blocked popup leaves its instance open for a retry; this page starts a
		// new one instead.
		await attempt.instance?.close();
	}
}
