import { getComponentDimensions } from "./config";
import { elements } from "./elements";
import { getDefaultValue } from "./props-bar";
import { currentPropValues } from "./state";
import type {
	IframeStyle,
	PlaygroundConfig,
	PropDefinition,
	RenderContext,
} from "./types";

// Prism.js type declaration (loaded via CDN)
declare const Prism: {
	highlightElement: (element: Element) => void;
};

function generatePropSchemaCode(definition: PropDefinition): string {
	const { type, required, default: defaultValue } = definition;

	const builders: Record<string, string> = {
		string: "prop.string()",
		number: "prop.number()",
		boolean: "prop.boolean()",
		function: "prop.function()",
		array: "prop.array(prop.any())",
		object: "prop.any()",
	};
	let code = builders[type.toLowerCase()] ?? "prop.string()";

	if (defaultValue !== undefined) {
		code += `.default(${JSON.stringify(defaultValue)})`;
	}

	if (!required && defaultValue === undefined) {
		code += ".optional()";
	}

	return code;
}

export function generateCode(
	config: PlaygroundConfig,
	context: RenderContext,
	iframeStyle: IframeStyle,
): string {
	const customProps = Object.entries(config.props || {}).filter(
		([key]) => key !== "onGreet",
	);
	const propsEntries = [
		...customProps.map(
			([key, def]) =>
				`    ${JSON.stringify(key)}: ${generatePropSchemaCode(def)}`,
		),
		"    onGreet: prop.function().optional()",
	].join(",\n");

	const instancePropsEntries = customProps
		.map(([key, def]) => {
			const value =
				currentPropValues[key] ?? def.default ?? getDefaultValue(def);
			const literal =
				typeof value === "function"
					? "(...args) => console.log(...args)"
					: JSON.stringify(value);
			return `  ${JSON.stringify(key)}: ${literal}`;
		})
		.join(",\n");

	const styleEntries = Object.entries(config.style || {})
		.map(([key, val]) => `    ${JSON.stringify(key)}: ${JSON.stringify(val)}`)
		.join(",\n");

	const styleStr = styleEntries ? `  style: {\n${styleEntries}\n  },` : "";
	const propsStr = propsEntries ? `  props: {\n${propsEntries}\n  },` : "";

	const instanceCode = `// Create and render component
const myComponent = MyComponent({
${instancePropsEntries ? `${instancePropsEntries},` : ""}
  onGreet: (msg) => console.log('Greeting:', msg),
});
myComponent.event.on('close', () => console.log('Closing'));
myComponent.event.on('error', (err) => console.error(err));`;

	const isModal = context === "iframe" && iframeStyle === "modal";
	const ms = config.modalStyle || {};

	if (isModal) {
		const modalWidth = ms.width || 500;
		const modalHeight = ms.height || 400;

		return `import { create, prop } from 'forgeframe';

// Define your modal component
const MyComponent = create({
  tag: ${JSON.stringify(config.tag)},
  url: ${JSON.stringify(config.url)},
  dimensions: { width: ${modalWidth}, height: ${modalHeight} },
${styleStr}
  containerTemplate: ({ doc, frame, prerenderFrame, close, uid }) => {
    // Create overlay
    const overlay = doc.createElement('div');
    Object.assign(overlay.style, {
      position: 'fixed',
      inset: '0',
      background: ${JSON.stringify(ms.overlayBackground || "rgba(0, 0, 0, 0.5)")},
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: '10000',
    });
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close();
    });

    // Create modal box
    const modal = doc.createElement('div');
    Object.assign(modal.style, {
      background: ${JSON.stringify(ms.boxBackground || "#ffffff")},
      borderRadius: ${JSON.stringify(ms.borderRadius || "8px")},
      boxShadow: ${JSON.stringify(ms.boxShadow || "0 20px 60px rgba(0, 0, 0, 0.3)")},
      border: ${JSON.stringify(`1px solid ${ms.borderColor || "#e0e0e0"}`)},
      overflow: 'hidden',
    });

    // Create header
    const header = doc.createElement('div');
    Object.assign(header.style, {
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      padding: '0.75rem 1rem',
      background: ${JSON.stringify(ms.headerBackground || "#fafafa")},
      borderBottom: ${JSON.stringify(`1px solid ${ms.borderColor || "#e0e0e0"}`)},
    });

    const title = doc.createElement('span');
    title.textContent = 'My Component';
    title.style.color = ${JSON.stringify(ms.headerColor || "#333333")};

    const closeBtn = doc.createElement('button');
    closeBtn.innerHTML = '&times;';
    closeBtn.style.cssText = 'background:none;border:none;font-size:1.5rem;cursor:pointer;';
    closeBtn.addEventListener('click', () => close());

    header.append(title, closeBtn);

    // Create body for iframe
    const body = doc.createElement('div');
    body.style.cssText = 'width:${modalWidth}px;height:${modalHeight}px;position:relative;';
    if (prerenderFrame) body.appendChild(prerenderFrame);
    if (frame) body.appendChild(frame);

    modal.append(header, body);
    overlay.appendChild(modal);
    return overlay;
  },
${propsStr}
});

${instanceCode}

await myComponent.render(document.body);`;
	}

	// Non-modal (embedded iframe or popup)
	const dimensions = getComponentDimensions(config, context);
	const dimensionsStr = dimensions
		? `  dimensions: { width: ${JSON.stringify(dimensions.width)}, height: ${JSON.stringify(dimensions.height)} },`
		: "";

	return `import { create, prop } from 'forgeframe';

// Define your component
const MyComponent = create({
  tag: ${JSON.stringify(config.tag)},
  url: ${JSON.stringify(config.url)},
${dimensionsStr}
${styleStr}
${propsStr}
});

${instanceCode}

await myComponent.render('#container'${context === "popup" ? `, '${context}'` : ""});`;
}

export function updateCodePreview(
	config: PlaygroundConfig,
	context: RenderContext,
	iframeStyle: IframeStyle,
) {
	const code = generateCode(config, context, iframeStyle);
	elements.codeOutput.textContent = code;
	if (typeof Prism !== "undefined") {
		Prism.highlightElement(elements.codeOutput);
	}
}
