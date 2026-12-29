import type { Component, ComponentOptions } from "../types/runtime";

const registeredTags = new Set<string>();

const INTERNAL_COMPONENT_OPTIONS = Symbol("forgeframe.component.options");

type InternalForgeFrameComponent = Component & {
	[INTERNAL_COMPONENT_OPTIONS]?: ComponentOptions;
};

export function registerComponent(
	component: Component,
	options: ComponentOptions,
): void {
	(component as InternalForgeFrameComponent)[INTERNAL_COMPONENT_OPTIONS] =
		options;
	registeredTags.add(options.tag);
}

export function hasRegisteredComponent(tag: string): boolean {
	return registeredTags.has(tag);
}

export function getComponentOptions(
	/** Any factory returned by `create()`, whatever its props and exports. */
	component: object,
): ComponentOptions | undefined {
	return (component as InternalForgeFrameComponent)[INTERNAL_COMPONENT_OPTIONS];
}

export function clearRegisteredComponents(): void {
	registeredTags.clear();
}
