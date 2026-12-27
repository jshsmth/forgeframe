import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearComponents, closeAll, create } from "@/core/component";
import { ConsumerComponent } from "@/core/consumer";
import { RESERVED_PROP_NAMES } from "@/core/host/reserved-props";
import { createDeferred } from "@/utils/promise";
import { elements } from "../../../playground/consumer/elements";
import { log, setStatus } from "../../../playground/consumer/logger";
import {
	renderPropsBar,
	setOnConfigChange,
} from "../../../playground/consumer/props-bar";
import {
	createModalTemplate,
	renderComponent,
} from "../../../playground/consumer/renderer";
import {
	currentConfig,
	currentPropValues,
	propInputDrafts,
	recordRunningConfiguration,
	resetPropValues,
	runningConfiguration,
	setCurrentConfig,
	setInstance,
} from "../../../playground/consumer/state";
import { checkRenderValidation } from "../render-validation";

vi.mock("../../../playground/consumer/logger", () => ({
	log: vi.fn(),
	setStatus: vi.fn(),
	setButtonsEnabled: vi.fn(),
}));

beforeEach(() => {
	elements.propsBar = document.createElement("div");
	document.body.append(elements.propsBar);
});
afterEach(async () => {
	await closeAll();
	clearComponents();
	setInstance(null);
	resetPropValues();
	document.body.replaceChildren();
});

/**
 * Submits `count` = 1 through the editor of a running instance whose
 * `updateProps()` returns `result`.
 */
function submitCountUpdate(result: Promise<void>) {
	const config = {
		tag: "pending-editor",
		url: "https://example.com",
		props: { count: { type: "number", default: 0 } },
	};
	setCurrentConfig(config);
	const target = create({
		tag: config.tag,
		url: config.url,
	})({ count: 0, onGreet: () => {} });
	setInstance(target);
	recordRunningConfiguration("iframe", "embedded", { count: 0 });
	const status = document.createElement("p");
	status.id = "configuration-summary";
	document.body.append(status);
	const update = vi.spyOn(target, "updateProps").mockReturnValue(result);
	renderPropsBar(config);
	const input = elements.propsBar.querySelector("input[data-prop]");
	const button = elements.propsBar.querySelector<HTMLButtonElement>(
		"button[data-update-prop]",
	);
	if (!(input instanceof HTMLInputElement) || !button)
		throw new Error("Missing prop controls");
	input.value = "1";
	input.dispatchEvent(new Event("input"));
	button.click();
	return { input, button, status, update };
}

describe("playground prop editor", () => {
	it.each([...RESERVED_PROP_NAMES])(
		"rejects reserved host-control name %s without changing configuration",
		(name) => {
			const config = {
				tag: "reserved-editor",
				url: "https://example.com",
				props: {},
			};
			setCurrentConfig(config);
			const changed = vi.fn();
			setOnConfigChange(changed);
			renderPropsBar(config);
			const input =
				elements.propsBar.querySelector<HTMLInputElement>("#new-prop-name");
			if (!input) throw new Error("Missing Add Prop input");
			input.value = name;
			elements.propsBar
				.querySelector<HTMLButtonElement>("#btn-confirm-add")
				?.click();
			expect(currentConfig.props).toEqual({});
			expect(Object.hasOwn(currentPropValues, name)).toBe(false);
			expect(changed).not.toHaveBeenCalled();
			expect(log).toHaveBeenLastCalledWith(
				"A non-reserved prop name is required",
				"error",
			);
		},
	);

	it("refuses an onGreet prop, which the playground replaces with its own", () => {
		const config = {
			tag: "greet-editor",
			url: "https://example.com",
			props: {},
		};
		setCurrentConfig(config);
		renderPropsBar(config);
		const input =
			elements.propsBar.querySelector<HTMLInputElement>("#new-prop-name");
		if (!input) throw new Error("Missing Add Prop input");
		input.value = "onGreet";
		elements.propsBar
			.querySelector<HTMLButtonElement>("#btn-confirm-add")
			?.click();
		expect(currentConfig.props).toEqual({});
		expect(elements.propsBar.textContent).toContain(
			"The playground already passes its own onGreet callback. Choose another name.",
		);
	});

	it("preserves quoted names and HTML-like values as text", async () => {
		const key = 'display"name';
		const value = '<img src=x onerror="alert(1)">';
		renderPropsBar({
			tag: "editor",
			url: "https://example.com",
			props: { [key]: { type: "string", default: value } },
		});
		expect(elements.propsBar.querySelector("img")).toBeNull();
		const input = elements.propsBar.querySelector("input");
		expect(input?.value).toBe(value);
		expect(input?.dataset.prop).toBe(key);
		if (!input) throw new Error("Missing prop input");
		input.value = 'updated "value"';
		elements.propsBar
			.querySelector<HTMLButtonElement>("button[data-update-prop]")
			?.click();
		await Promise.resolve();
		expect(currentPropValues[key]).toBe(input.value);
	});

	it.each([
		{
			type: "array",
			value: [1, "two"],
			edited: '[3,"four"]',
			expected: [3, "four"],
		},
		{
			type: "object",
			value: { count: 1 },
			edited: '{"count":2}',
			expected: { count: 2 },
		},
	])("edits $type values as JSON", ({ type, value, edited, expected }) => {
		renderPropsBar({
			tag: "editor",
			url: "https://example.com",
			props: { data: { type, default: value } },
		});
		const input = elements.propsBar.querySelector("input");
		if (!input) throw new Error("Missing prop input");
		expect(input.value).toBe(JSON.stringify(value));
		input.value = edited;
		input.dispatchEvent(new Event("change"));
		expect(currentPropValues.data).toEqual(expected);
		input.value = "invalid JSON";
		input.dispatchEvent(new Event("change"));
		expect(currentPropValues.data).toEqual(expected);
	});

	it("keeps invalid numbers out of the current snapshot", () => {
		renderPropsBar({
			tag: "editor",
			url: "https://example.com",
			props: { count: { type: "number", default: 5 } },
		});
		const input = elements.propsBar.querySelector("input");
		if (!input) throw new Error("Missing prop input");
		input.value = "";
		input.dispatchEvent(new Event("change"));
		expect(currentPropValues.count).toBe(5);
	});
	it.each([
		{
			label: "a newer valid draft",
			nextText: "2",
			expectedValue: 2,
			valid: true,
			fieldError: false,
			summary: "Draft changes pending",
		},
		{
			label: "a newer incomplete draft",
			nextText: "",
			expectedValue: 1,
			valid: false,
			fieldError: false,
			summary: "Draft contains incomplete or invalid values",
		},
		{
			label: "the unchanged submitted draft",
			nextText: "1",
			expectedValue: 1,
			valid: true,
			fieldError: true,
			summary: "Draft contains invalid values",
		},
	])(
		"associates a rejected update with its submitted text, preserving $label",
		async ({ nextText, expectedValue, valid, fieldError, summary }) => {
			const pending = createDeferred<void>();
			const { input, button, status, update } = submitCountUpdate(
				pending.promise,
			);
			expect(update).toHaveBeenCalledWith({ count: 1 });
			expect(button.disabled).toBe(true);
			input.value = nextText;
			input.dispatchEvent(new Event("input"));
			pending.reject(new Error("Submitted update rejected"));
			await vi.waitFor(() => expect(button.disabled).toBe(false));
			expect(input.value).toBe(nextText);
			expect(currentPropValues.count).toBe(expectedValue);
			expect(propInputDrafts.count).toEqual({ text: nextText, valid });
			expect(runningConfiguration?.props.count).toBe("0");
			expect(input.getAttribute("aria-invalid")).toBe(String(fieldError));
			expect(status.textContent).toContain(summary);
			const error = elements.propsBar.querySelector(".field-error");
			if (fieldError)
				expect(error?.textContent).toBe(
					"Submitted update rejected. Correct this value and try again.",
				);
			else expect(error?.textContent).toBe("");
			expect(log).toHaveBeenLastCalledWith(
				"Could not update count: Error: Submitted update rejected",
				"error",
			);
		},
	);
	it("clears a rejected Apply error while typing an invalid draft and validates the new draft on change", async () => {
		const { input, button, status, update } = submitCountUpdate(
			Promise.reject(new Error("Submitted update rejected")),
		);
		await vi.waitFor(() => expect(button.disabled).toBe(false));
		const error = elements.propsBar.querySelector(".field-error");
		expect(error?.textContent).toContain("Submitted update rejected");
		expect(input.getAttribute("aria-invalid")).toBe("true");
		const logCount = vi.mocked(log).mock.calls.length;
		input.value = "";
		input.dispatchEvent(new Event("input"));
		expect(error?.textContent).toBe("");
		expect(input.getAttribute("aria-invalid")).toBe("false");
		expect(propInputDrafts.count).toEqual({ text: "", valid: false });
		expect(currentPropValues.count).toBe(1);
		expect(runningConfiguration?.props.count).toBe("0");
		expect(status.textContent).toContain(
			"Draft contains incomplete or invalid values",
		);
		expect(log).toHaveBeenCalledTimes(logCount);
		input.dispatchEvent(new Event("change"));
		expect(error?.textContent).toContain("Expected a finite number");
		expect(error?.textContent).not.toContain("Submitted update rejected");
		expect(input.getAttribute("aria-invalid")).toBe("true");
		expect(update).toHaveBeenCalledTimes(1);
	});
	it("logs the submitted value after an update succeeds while preserving a newer draft", async () => {
		const pending = createDeferred<void>();
		const { input, button, status, update } = submitCountUpdate(
			pending.promise,
		);
		expect(update).toHaveBeenCalledWith({ count: 1 });
		expect(button.disabled).toBe(true);
		input.value = "2";
		input.dispatchEvent(new Event("input"));
		pending.resolve();
		await vi.waitFor(() => expect(button.disabled).toBe(false));
		expect(log).toHaveBeenLastCalledWith("Updated count to: 1", "info");
		expect(runningConfiguration?.props.count).toBe("1");
		expect(input.value).toBe("2");
		expect(currentPropValues.count).toBe(2);
		expect(propInputDrafts.count).toEqual({ text: "2", valid: true });
		expect(status.textContent).toContain("Draft changes pending");
	});
	it("renders typed editor values without converting composites or callbacks to strings", async () => {
		const config = {
			tag: "typed-editor",
			url: "https://example.com",
			props: {
				items: { type: "array", required: true, default: [1] },
				record: { type: "object", required: true, default: { count: 2 } },
				onRun: { type: "function", required: true },
			},
		};
		setCurrentConfig(config);
		renderPropsBar(config);
		let validationError: unknown = null;
		const render = vi
			.spyOn(ConsumerComponent.prototype, "render")
			.mockImplementation(async function (
				this: ConsumerComponent<Record<string, unknown>>,
			) {
				try {
					checkRenderValidation(this);
				} catch (error) {
					validationError = error;
				}
			});
		await renderComponent();
		expect(render).toHaveBeenCalledOnce();
		expect(validationError).toBeNull();
		expect(currentPropValues.items).toEqual([1]);
		expect(currentPropValues.record).toEqual({ count: 2 });
		expect(currentPropValues.onRun).toBeTypeOf("function");
	});

	describe("when rendering does not finish", () => {
		beforeEach(() => {
			setCurrentConfig({
				tag: "unfinished-render",
				url: "https://example.com",
				props: {},
			});
			vi.mocked(setStatus).mockClear();
		});

		it("stays closed when the component is closed while it loads", async () => {
			const loading = createDeferred<void>();
			vi.spyOn(ConsumerComponent.prototype, "render").mockReturnValue(
				loading.promise,
			);
			const rendering = renderComponent();
			await closeAll();
			loading.reject(new Error("closed before rendering completed"));
			await rendering;
			expect(setStatus).toHaveBeenLastCalledWith("Closed", "idle");
			expect(log).not.toHaveBeenCalledWith(
				expect.stringContaining("Render failed"),
				"error",
			);
		});

		it("closes an instance that a failed render leaves open, and stays failed", async () => {
			vi.spyOn(ConsumerComponent.prototype, "render").mockRejectedValue(
				new Error("popup blocked"),
			);
			const close = vi.spyOn(ConsumerComponent.prototype, "close");
			await renderComponent();
			expect(close).toHaveBeenCalledOnce();
			expect(setStatus).toHaveBeenLastCalledWith("Failed", "error");
		});
	});

	it("builds a modal from the current prop configuration", () => {
		const Modal = createModalTemplate({
			tag: "modal-editor",
			url: "https://example.com",
			props: { second: { type: "number" } },
		});
		const instance = Modal({ second: 2, onGreet: () => {} });
		expect(() => checkRenderValidation(instance)).not.toThrow();
	});
});
