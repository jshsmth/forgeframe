export type RenderContext = "iframe" | "popup";
export type IframeStyle = "embedded" | "modal";

interface ModalStyle {
	overlayBackground?: string;
	boxBackground?: string;
	borderRadius?: string;
	boxShadow?: string;
	width?: number;
	height?: number;
	headerBackground?: string;
	headerColor?: string;
	borderColor?: string;
}

export interface PropDefinition {
	/** One of: 'string', 'number', 'boolean', 'function', 'array', 'object'. */
	type: string;
	required?: boolean;
	default?: unknown;
}

export interface PlaygroundConfig {
	tag: string;
	url: string;
	dimensions?: {
		width?: string | number;
		height?: string | number;
	};
	style?: Record<string, string | number>;
	modalStyle?: ModalStyle | undefined;
	props?: Record<string, PropDefinition>;
}

// Dynamic props - any user-defined props plus the optional host-facing callback
export type DynamicProps = Record<string, unknown> & {
	onGreet?: (message: string) => void;
};
