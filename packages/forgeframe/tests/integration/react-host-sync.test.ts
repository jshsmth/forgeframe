/** React commits synchronize through the real consumer/host messaging pipeline. */

import { create, prop } from "forgeframe";
import { createReactComponent, type ReactInstance } from "forgeframe/react";
import * as React from "react";
import { flushSync } from "react-dom";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgeFrameError } from "../forgeframe-error";
import {
	createIframeIntegrationHarness,
	type IframeIntegrationHarness,
} from "./helpers";

const definitions = { title: prop.string() };

/** Creates a component with one required `title` prop and its React wrapper. */
function createTitleComponent(tag: string) {
	const Component = create({
		tag,
		url: "https://host.example.com/widget",
		props: definitions,
	});
	return { Component, Wrapped: createReactComponent(Component) };
}

/**
 * Renders two wrappers, one with an object ref and one with a callback ref,
 * and records the object ref's node from a parent layout effect.
 */
function RefLayoutParent({
	Wrapped,
	observed,
	forwardedRef,
}: {
	Wrapped: React.ComponentType<{
		title: string;
		ref?: React.Ref<HTMLDivElement>;
	}>;
	observed: Array<HTMLDivElement | null>;
	forwardedRef: React.RefCallback<HTMLDivElement>;
}) {
	const ref = React.useRef<HTMLDivElement>(null);
	React.useLayoutEffect(() => {
		observed.push(ref.current);
	}, [observed]);
	return React.createElement(
		React.Fragment,
		null,
		React.createElement(Wrapped, { title: "layout", ref }),
		React.createElement(Wrapped, { title: "cleanup", ref: forwardedRef }),
	);
}

/** A shop that hides the form when it closes. */
function ShopWithForm({
	Wrapped,
	onClose,
}: {
	Wrapped: React.ComponentType<{ title: string; onClose: () => void }>;
	onClose: () => void;
}): React.ReactElement | null {
	const [open, setOpen] = React.useState(true);
	return open
		? React.createElement(Wrapped, {
				title: "hello",
				onClose: () => {
					onClose();
					setOpen(false);
				},
			})
		: null;
}

/** A page that changes the wrapper's props as soon as it has mounted. */
function ChangesAtOnce({
	Wrapped,
	onClose,
	change,
}: {
	Wrapped: React.ComponentType<Record<string, unknown>>;
	onClose: () => void;
	change: Record<string, unknown> | null;
}): React.ReactElement | null {
	const [first, setFirst] = React.useState(true);
	React.useLayoutEffect(() => setFirst(false), []);
	if (!first && !change) return null;
	const props = { key: "a", title: "hello", onClose };
	return React.createElement(Wrapped, { ...props, ...(first ? {} : change) });
}

describe("React commits across the host boundary", () => {
	let harness: IframeIntegrationHarness;
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
		harness = createIframeIntegrationHarness();
		// React flushes effects through iframe opening before the test can attach
		// the host. Supply the browser window at that boundary from the outset.
		vi.spyOn(
			HTMLIFrameElement.prototype,
			"contentWindow",
			"get",
		).mockReturnValue(harness.hostWindow);
		container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
	});

	afterEach(async () => {
		await React.act(async () => root.unmount());
		// Restore spies first, so cleanup's own restores are not overwritten.
		vi.restoreAllMocks();
	});

	async function commit(node: React.ReactNode): Promise<void> {
		await React.act(async () => root.render(node));
	}

	it("renders the driver's container styles and forwards its DOM ref without leaking wrapper props to the host", async () => {
		const { Component, Wrapped } = createTitleComponent(
			"react-driver-container-contract",
		);
		expect(Wrapped.displayName).toBe(
			"ForgeFrame(react-driver-container-contract)",
		);
		const ref = React.createRef<HTMLDivElement>();
		await commit(
			React.createElement(Wrapped, {
				title: "hello",
				ref,
				className: "custom-wrapper",
				style: { backgroundColor: "red" },
			}),
		);
		expect(ref.current).toBe(container.firstElementChild);
		expect(ref.current?.className).toBe("custom-wrapper");
		expect(ref.current?.style.display).toBe("inline-block");
		expect(ref.current?.style.backgroundColor).toBe("red");
		const { hostProps, iframe } = await harness.bootstrapIframeHost(
			container,
			definitions,
		);
		await vi.waitFor(() => expect(iframe.style.visibility).toBe("visible"));
		expect(hostProps).toEqual({ title: "hello" });
		await commit(null);
		expect(ref.current).toBeNull();
		expect(Component.instances).toHaveLength(0);
	});

	it.each(["children", "data-testid", "aria-label"])(
		"reports the undeclared prop %s to onError and never opens the frame",
		async (name) => {
			const { Wrapped } = createTitleComponent(`react-undeclared-${name}`);
			const onError = vi.fn();
			const props = { title: "hello", onError, [name]: "extra" };
			await commit(React.createElement(Wrapped, props));
			await vi.waitFor(() =>
				expect(onError).toHaveBeenCalledExactlyOnceWith(
					forgeFrameError("VALIDATION", `Prop "${name}" is not declared`),
				),
			);
			expect(container.querySelector("iframe")).toBeNull();
		},
	);

	it("attaches the forwarded ref before parent layout effects and honors React 19 ref cleanups", async () => {
		const { Component, Wrapped } = createTitleComponent(
			"react-driver-commit-phase-ref",
		);
		const observed: Array<HTMLDivElement | null> = [];
		const cleanup = vi.fn();
		const forwardedRef = vi.fn((_node: HTMLDivElement | null) => cleanup);
		await commit(
			React.createElement(RefLayoutParent, {
				Wrapped,
				observed,
				forwardedRef,
			}),
		);
		expect(observed).toEqual([container.firstElementChild]);
		expect(forwardedRef).toHaveBeenCalledExactlyOnceWith(container.children[1]);

		await commit(null);
		expect(cleanup).toHaveBeenCalledOnce();
		expect(forwardedRef).toHaveBeenCalledOnce();
		expect(Component.instances).toHaveLength(0);
	});

	it("uses the latest lifecycle callbacks and ref while equivalent commits avoid host notifications", async () => {
		const { Component, Wrapped } = createTitleComponent(
			"react-latest-observers",
		);
		const oldRendered = vi.fn();
		const oldClose = vi.fn();
		const oldError = vi.fn();
		const rendered = vi.fn();
		const closed = vi.fn();
		const onError = vi.fn();
		const oldRef = vi.fn();
		const ref = vi.fn();
		await commit(
			React.createElement(Wrapped, {
				title: "hello",
				ref: oldRef,
				onRendered: oldRendered,
				onClose: oldClose,
				onError: oldError,
			}),
		);
		const mount = container.firstElementChild;
		await commit(
			React.createElement(Wrapped, {
				title: "hello",
				ref,
				onRendered: rendered,
				onClose: closed,
				onError,
			}),
		);
		expect(oldRef.mock.calls).toEqual([[mount], [null]]);
		expect(ref).toHaveBeenCalledExactlyOnceWith(mount);
		const { host, iframe } = await harness.bootstrapIframeHost(
			container,
			definitions,
		);
		await vi.waitFor(() => expect(rendered).toHaveBeenCalledOnce());
		expect(oldRendered).not.toHaveBeenCalled();
		const updates = vi.fn();
		host.onProps(updates);
		await commit(
			React.createElement(Wrapped, {
				title: "hello",
				ref,
				onRendered: rendered,
				onClose: closed,
				onError,
				className: "updated-class",
			}),
		);
		await harness.flushMessages();
		expect(updates).not.toHaveBeenCalled();
		await commit(
			React.createElement(Wrapped, {
				title: "updated",
				ref,
				onRendered: rendered,
				onClose: closed,
				onError,
			}),
		);
		await vi.waitFor(() =>
			expect(updates).toHaveBeenCalledExactlyOnceWith({ title: "updated" }),
		);
		expect(container.querySelector("iframe")).toBe(iframe);
		await React.act(async () => {
			await harness.withHostGlobalsAsync(() =>
				host.reportError(new Error("host operation failed")),
			);
		});
		expect(onError).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining({ message: "host operation failed" }),
		);
		expect(oldError).not.toHaveBeenCalled();
		await React.act(async () => {
			await harness.withHostGlobalsAsync(() => host.close());
		});
		expect(closed).toHaveBeenCalledOnce();
		expect(oldClose).not.toHaveBeenCalled();
		expect(Component.instances).toHaveLength(0);
		expect(container.querySelector("iframe")).toBeNull();
		await commit(null);
		expect(ref.mock.calls).toEqual([[mount], [null]]);
		expect(closed).toHaveBeenCalledOnce();
	});

	it("recovers from a blocked popup by changing context without replacing the forwarded container", async () => {
		vi.spyOn(window, "open").mockReturnValue(null);
		const { Component, Wrapped } = createTitleComponent(
			"react-render-context-recovery",
		);
		const ref = React.createRef<HTMLDivElement>();
		const onError = vi.fn();
		const onRendered = vi.fn();
		await commit(
			React.createElement(Wrapped, {
				title: "hello",
				context: "popup",
				ref,
				onError,
				onRendered,
			}),
		);
		await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
		expect(container.textContent).toContain("Error:");
		expect(container.textContent).toContain("Popup blocked by browser");
		const mount = ref.current;
		expect(mount).toBe(container.firstElementChild);
		await commit(
			React.createElement(Wrapped, {
				title: "hello",
				context: "iframe",
				ref,
				onError,
				onRendered,
			}),
		);
		const { hostProps, iframe } = await harness.bootstrapIframeHost(
			container,
			definitions,
		);
		await vi.waitFor(() => expect(onRendered).toHaveBeenCalledOnce());
		expect(hostProps.title).toBe("hello");
		expect(ref.current).toBe(mount);
		expect(container.textContent).toBe("");
		expect(mount?.querySelector("iframe")).toBe(iframe);
		expect(onError).toHaveBeenCalledOnce();
		expect(Component.instances).toHaveLength(1);
	});

	it("finishes the current StrictMode mount while discarding the cancelled replay instance", async () => {
		const { Component, Wrapped } = createTitleComponent(
			"react-strictmode-real-host",
		);
		const onError = vi.fn();
		const onRendered = vi.fn();
		const instanceRef = vi.fn();
		await commit(
			React.createElement(
				React.StrictMode,
				null,
				React.createElement(Wrapped, {
					title: "hello",
					instanceRef,
					onError,
					onRendered,
				}),
			),
		);
		const { hostProps, iframe } = await harness.bootstrapIframeHost(
			container,
			definitions,
		);
		await vi.waitFor(() => expect(onRendered).toHaveBeenCalledOnce());
		expect(hostProps.title).toBe("hello");
		expect(Component.instances).toHaveLength(1);
		expect(instanceRef).toHaveBeenCalledOnce();
		const handle = instanceRef.mock.calls[0]?.[0] as ReactInstance;
		expect(handle.uid).toBe(Component.instances[0]?.uid);
		expect(container.querySelectorAll("iframe")).toHaveLength(1);
		expect(iframe.style.visibility).toBe("visible");
		expect(onError).not.toHaveBeenCalled();
		await commit(null);
		expect(instanceRef.mock.calls).toEqual([[handle], [null]]);
		expect(Component.instances).toHaveLength(0);
		expect(container.querySelector("iframe")).toBeNull();
		expect(onError).not.toHaveBeenCalled();
	});

	it.each([
		{ mode: "StrictMode", wrapper: React.StrictMode },
		{ mode: "production", wrapper: React.Fragment },
	])(
		"calls onClose once in $mode, when the form goes away",
		async ({ mode, wrapper }) => {
			const { Component, Wrapped } = createTitleComponent(
				`react-close-${mode.toLowerCase()}`,
			);
			const onClose = vi.fn();
			await commit(
				React.createElement(
					wrapper,
					null,
					React.createElement(ShopWithForm, { Wrapped, onClose }),
				),
			);
			const { host } = await harness.bootstrapIframeHost(
				container,
				definitions,
			);
			await vi.waitFor(() =>
				expect(Component.instances[0]?.uid).toBe(host.uid),
			);
			expect(onClose).not.toHaveBeenCalled();
			await React.act(async () => host.close());
			expect(onClose).toHaveBeenCalledOnce();
			expect(container.querySelector("iframe")).toBeNull();
		},
	);

	const modes = [
		{ mode: "plain", Mode: React.Fragment },
		{ mode: "StrictMode", Mode: React.StrictMode },
	];

	it.each(
		modes.flatMap((mode) => [
			{ ...mode, what: "hides it", change: null },
			{ ...mode, what: "changes its key", change: { key: "b" } },
			{ ...mode, what: "changes its context", change: { context: "popup" } },
		]),
	)(
		"calls onClose once when the page $what as soon as it mounts ($mode)",
		async ({ Mode, what, change }) => {
			vi.spyOn(harness.consumerWindow, "open").mockReturnValue(
				harness.hostWindow,
			);
			const { Component, Wrapped } = createTitleComponent(
				`react-driver-at-once-${Mode === React.StrictMode}-${what.replaceAll(" ", "-")}`,
			);
			const onClose = vi.fn();
			await commit(
				React.createElement(
					Mode,
					null,
					React.createElement(ChangesAtOnce, {
						Wrapped: Wrapped as never,
						onClose,
						change,
					}),
				),
			);

			expect(onClose).toHaveBeenCalledOnce();
			expect(Component.instances).toHaveLength(change ? 1 : 0);
			await commit(null);
			expect(onClose).toHaveBeenCalledTimes(change ? 2 : 1);
		},
	);

	it.each(modes)(
		"calls onClose once when it is unmounted in the task that mounts it ($mode)",
		async ({ Mode }) => {
			const { Component, Wrapped } = createTitleComponent(
				`react-driver-same-task-${Mode === React.StrictMode}`,
			);
			const onClose = vi.fn();
			await React.act(async () => {
				flushSync(() =>
					root.render(
						React.createElement(
							Mode,
							null,
							React.createElement(Wrapped, { title: "hello", onClose }),
						),
					),
				);
				flushSync(() => root.render(null));
			});

			expect(onClose).toHaveBeenCalledOnce();
			expect(Component.instances).toEqual([]);
		},
	);

	it("calls onClose once when it closes and is unmounted in the task that mounts it", async () => {
		const { Component, Wrapped } = createTitleComponent(
			"react-driver-same-task-close",
		);
		const onClose = vi.fn();
		await React.act(async () => {
			flushSync(() =>
				root.render(React.createElement(Wrapped, { title: "hello", onClose })),
			);
			void Component.instances[0]?.close();
			flushSync(() => root.render(null));
		});

		expect(onClose).toHaveBeenCalledOnce();
		expect(Component.instances).toEqual([]);
	});

	it("contains rejected lifecycle observers while rendering and teardown still complete", async () => {
		const { Component, Wrapped } = createTitleComponent(
			"react-rejected-lifecycle-observers",
		);
		const renderedError = new Error("rendered observer failed");
		const closedError = new Error("close observer failed");
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		const onError = vi.fn();
		await commit(
			React.createElement(Wrapped, {
				title: "hello",
				onError,
				onRendered: async () => {
					throw renderedError;
				},
				onClose: async () => {
					throw closedError;
				},
			}),
		);
		const { hostProps, iframe } = await harness.bootstrapIframeHost(
			container,
			definitions,
		);
		await vi.waitFor(() =>
			expect(log).toHaveBeenCalledWith(
				"Error in React onRendered callback:",
				renderedError,
			),
		);
		expect(iframe.style.visibility).toBe("visible");
		expect(hostProps.title).toBe("hello");
		await commit(null);
		await vi.waitFor(() =>
			expect(log).toHaveBeenCalledWith(
				'Error in async event handler for "close":',
				closedError,
			),
		);
		expect(Component.instances).toHaveLength(0);
		expect(container.querySelector("iframe")).toBeNull();
		expect(onError).not.toHaveBeenCalled();
	});

	it("contains a rejected onError callback and still delivers the next valid React commit", async () => {
		const definitions = { amount: prop.number().min(0) };
		const Component = create({
			tag: "react-rejected-error-observer",
			url: "https://host.example.com/widget",
			props: definitions,
		});
		const Wrapped = createReactComponent(Component);
		const observerError = new Error("error observer rejected");
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		const onError = vi.fn(async (_error: Error) => {
			throw observerError;
		});
		await commit(React.createElement(Wrapped, { amount: 1, onError }));
		const { host, hostProps, iframe } = await harness.bootstrapIframeHost(
			container,
			definitions,
		);
		await vi.waitFor(() => expect(iframe.style.visibility).toBe("visible"));
		const snapshots: number[] = [];
		host.onProps(({ amount }) => {
			snapshots.push(amount);
		});
		await commit(React.createElement(Wrapped, { amount: -1, onError }));
		await vi.waitFor(() =>
			expect(log).toHaveBeenCalledWith(
				"Error in React onError callback:",
				observerError,
			),
		);
		expect(hostProps.amount).toBe(1);
		expect(snapshots).toEqual([]);
		expect(onError).toHaveBeenCalledExactlyOnceWith(
			forgeFrameError("VALIDATION", "Number must be >= 0"),
		);
		await commit(React.createElement(Wrapped, { amount: 2, onError }));
		await vi.waitFor(() => expect(hostProps.amount).toBe(2));
		expect(snapshots).toEqual([2]);
		expect(container.querySelector("iframe")).toBe(iframe);
		expect(onError).toHaveBeenCalledOnce();
	});

	it("delivers commits made before host readiness in order after the handshake", async () => {
		const { Wrapped } = createTitleComponent("react-host-render-gate");
		const onError = vi.fn();
		const onRendered = vi.fn();
		await commit(
			React.createElement(Wrapped, { title: "initial", onError, onRendered }),
		);
		const iframe = await harness.waitForIframe(container);
		harness.attachHostToIframe(iframe);
		await commit(
			React.createElement(Wrapped, { title: "second", onError, onRendered }),
		);
		await commit(
			React.createElement(Wrapped, { title: "third", onError, onRendered }),
		);
		expect(onRendered).not.toHaveBeenCalled();
		expect(onError).not.toHaveBeenCalled();

		const host = harness.bootstrapHost(definitions);
		if (!host) throw new Error("Expected an initialized host");
		const snapshots: string[] = [];
		host.onProps(({ title }) => {
			snapshots.push(title);
		});
		await React.act(async () => {
			const props = await host.ready;
			await vi.waitFor(() => expect(props.title).toBe("third"));
		});
		expect(snapshots).toEqual(["initial", "second", "third"]);
		expect(onRendered).toHaveBeenCalledOnce();
		expect(onError).not.toHaveBeenCalled();
		expect(container.querySelectorAll("iframe")).toHaveLength(1);
	});

	it("resets omitted React props to defaults and removes optional host values without remounting", async () => {
		const definitions = {
			title: prop.string(),
			theme: { schema: prop.string().default("light"), queryParam: true },
			note: prop.string().optional(),
		};
		const Component = create({
			tag: "react-host-omitted-props",
			url: "https://host.example.com/widget",
			props: definitions,
		});
		const Wrapped = createReactComponent(Component);
		await commit(
			React.createElement(Wrapped, {
				title: "initial",
				theme: "dark",
				note: "temporary",
			}),
		);
		const { hostProps, iframe } = await harness.bootstrapIframeHost(
			container,
			Component,
		);
		await vi.waitFor(() => expect(iframe.style.visibility).toBe("visible"));
		expect(hostProps.theme).toBe("dark");
		expect(hostProps.note).toBe("temporary");
		await commit(React.createElement(Wrapped, { title: "updated" }));
		await vi.waitFor(() => expect(hostProps.title).toBe("updated"));
		expect(hostProps).toEqual({
			title: "updated",
			theme: "light",
		});
		expect(Object.hasOwn(hostProps, "note")).toBe(false);
		expect(container.querySelector("iframe")).toBe(iframe);
	});

	it("treats an explicit undefined prop like an omitted one", async () => {
		const definitions = {
			title: prop.string(),
			theme: prop.string().default("light"),
		};
		const Component = create({
			tag: "react-host-explicit-undefined",
			url: "https://host.example.com/widget",
			props: definitions,
		});
		const Wrapped = createReactComponent(Component);
		await commit(React.createElement(Wrapped, { title: "a", theme: "dark" }));
		const { host, hostProps, iframe } = await harness.bootstrapIframeHost(
			container,
			Component,
		);
		await vi.waitFor(() => expect(iframe.style.visibility).toBe("visible"));
		const notifications: Record<string, unknown>[] = [];
		host.onProps((props) => notifications.push({ ...props }));
		await commit(
			React.createElement(Wrapped, { title: "a", theme: undefined }),
		);
		await vi.waitFor(() => expect(hostProps.theme).toBe("light"));
		await commit(React.createElement(Wrapped, { title: "a" }));
		await commit(
			React.createElement(Wrapped, { title: "a", theme: undefined }),
		);
		await harness.flushMessages();
		expect(notifications).toEqual([{ title: "a", theme: "light" }]);
	});

	it("resets a removed callback prop to its default through React", async () => {
		const fallback = () => "fallback";
		const definitions = {
			label: prop
				.function({ args: [], returns: prop.string() })
				.default(() => fallback),
		};
		const Component = create({
			tag: "react-host-callback-reset",
			url: "https://host.example.com/widget",
			props: definitions,
		});
		const Wrapped = createReactComponent(Component);
		await commit(React.createElement(Wrapped, { label: () => "custom" }));
		const { hostProps, iframe } = await harness.bootstrapIframeHost(
			container,
			Component,
		);
		await vi.waitFor(() => expect(iframe.style.visibility).toBe("visible"));
		await expect(hostProps.label()).resolves.toBe("custom");
		await commit(React.createElement(Wrapped, {}));
		await vi.waitFor(async () =>
			expect(await hostProps.label()).toBe("fallback"),
		);
	});

	it("cancels an unready mount on unmount without reporting an error or retaining an instance", async () => {
		const Component = create({
			tag: "react-host-unmount-before-ready",
			url: "https://host.example.com/widget",
			props: { title: prop.string() },
		});
		const Wrapped = createReactComponent(Component);
		const ref = React.createRef<HTMLDivElement>();
		const onError = vi.fn();
		const onRendered = vi.fn();
		await commit(
			React.createElement(Wrapped, {
				title: "initial",
				ref,
				onError,
				onRendered,
			}),
		);
		const mount = ref.current;
		if (!mount) throw new Error("Expected the forwarded mount container");
		expect(mount.querySelector("iframe")).not.toBeNull();
		expect(Component.instances).toHaveLength(1);
		await commit(null);
		await harness.flushMessages();
		expect(Component.instances).toHaveLength(0);
		expect(ref.current).toBeNull();
		expect(mount.querySelector("iframe")).toBeNull();
		expect(onRendered).not.toHaveBeenCalled();
		expect(onError).not.toHaveBeenCalled();
	});
	it("reports only the render failure when a commit was held during that render", async () => {
		const Component = create({
			tag: "react-held-update-render-failure",
			url: "https://host.example.com/widget",
			props: { title: prop.string() },
			initTimeout: 50,
		});
		const Wrapped = createReactComponent(Component);
		const onError = vi.fn();
		await commit(React.createElement(Wrapped, { title: "first", onError }));
		await commit(React.createElement(Wrapped, { title: "second", onError }));

		await vi.waitFor(() => expect(onError).toHaveBeenCalled());
		await harness.flushMessages();
		expect(onError).toHaveBeenCalledOnce();
		expect(onError.mock.calls[0]?.[0]).toEqual(forgeFrameError("INIT_TIMEOUT"));
	});

	it("sets instanceRef after render resolves, before onRendered, and exposes exports, resize and events", async () => {
		const definitions = { title: prop.string() };
		const Component = create({
			tag: "react-instance-ref",
			url: "https://host.example.com/widget",
			props: definitions,
			exports: prop.object({
				ready: prop.boolean(),
				total: prop.function({ args: [], returns: prop.number() }),
			}),
		});
		const Wrapped = createReactComponent(Component);
		const instanceRef =
			React.createRef<ReactInstance<{ ready: boolean; total: () => number }>>();
		const seenByOnRendered: unknown[] = [];
		const onRendered = vi.fn(() => {
			seenByOnRendered.push(instanceRef.current);
		});
		await commit(
			React.createElement(Wrapped, {
				title: "hello",
				instanceRef,
				onRendered,
			}),
		);
		expect(instanceRef.current).toBeNull();

		const { host, iframe } = await harness.bootstrapIframeHost(
			container,
			Component,
		);
		await vi.waitFor(() => expect(onRendered).toHaveBeenCalledOnce());
		const handle = instanceRef.current;
		if (!handle) throw new Error("Expected an instance handle");
		expect(seenByOnRendered).toEqual([handle]);
		expect(handle.uid).toBe(Component.instances[0]?.uid);
		expect(handle).not.toHaveProperty("render");
		expect(handle).not.toHaveProperty("updateProps");

		const exported = vi.fn();
		handle.event.on("exports", exported);
		await harness.withHostGlobalsAsync(() =>
			host.export({ ready: true, total: () => 42 }),
		);
		await vi.waitFor(() => expect(exported).toHaveBeenCalledOnce());
		expect(handle.exports?.ready).toBe(true);
		await expect(handle.exports?.total()).resolves.toBe(42);

		handle.resize({ width: 320, height: 180 });
		expect(iframe.style.width).toBe("320px");
		expect(iframe.style.height).toBe("180px");
		handle.hide();
		expect(iframe.style.display).toBe("none");
		handle.show();
		expect(iframe.style.visibility).toBe("visible");
		const focus = vi.spyOn(iframe, "focus");
		handle.focus();
		expect(focus).toHaveBeenCalled();

		await commit(null);
		expect(instanceRef.current).toBeNull();
	});

	it("clears instanceRef when the host closes, then calls onClose", async () => {
		const { Wrapped } = createTitleComponent("react-instance-ref-host-close");
		const instanceRef = React.createRef<ReactInstance>();
		const onRendered = vi.fn();
		const refAtClose: unknown[] = [];
		const onClose = vi.fn(() => {
			refAtClose.push(instanceRef.current);
		});
		await commit(
			React.createElement(Wrapped, {
				title: "hello",
				instanceRef,
				onRendered,
				onClose,
			}),
		);
		const { host } = await harness.bootstrapIframeHost(container, definitions);
		await vi.waitFor(() => expect(onRendered).toHaveBeenCalledOnce());
		expect(instanceRef.current).not.toBeNull();

		await React.act(async () => {
			await harness.withHostGlobalsAsync(() => host.close());
		});
		await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
		expect(refAtClose).toEqual([null]);
		expect(instanceRef.current).toBeNull();
	});

	it("gives a callback instanceRef the handle, then null, and moves it to a new ref", async () => {
		const { Wrapped } = createTitleComponent("react-instance-ref-callback");
		const first = vi.fn();
		const second = React.createRef<ReactInstance>();
		const onRendered = vi.fn();
		await commit(
			React.createElement(Wrapped, {
				title: "hello",
				instanceRef: first,
				onRendered,
			}),
		);
		await harness.bootstrapIframeHost(container, definitions);
		await vi.waitFor(() => expect(onRendered).toHaveBeenCalledOnce());
		const handle = first.mock.calls[0]?.[0] as ReactInstance;
		expect(first).toHaveBeenCalledExactlyOnceWith(handle);
		expect(handle).not.toBeNull();

		await commit(
			React.createElement(Wrapped, {
				title: "hello",
				instanceRef: second,
				onRendered,
			}),
		);
		expect(first.mock.calls).toEqual([[handle], [null]]);
		expect(second.current).toBe(handle);

		await commit(null);
		expect(second.current).toBeNull();
		expect(first).toHaveBeenCalledTimes(2);
	});

	it("clears instanceRef on a context change and after a failed render", async () => {
		const { Wrapped } = createTitleComponent("react-instance-ref-context");
		const instanceRef = vi.fn();
		const onRendered = vi.fn();
		const onError = vi.fn();
		const props = { title: "hello", instanceRef, onRendered, onError };
		await commit(React.createElement(Wrapped, props));
		await harness.bootstrapIframeHost(container, definitions);
		await vi.waitFor(() => expect(onRendered).toHaveBeenCalledOnce());
		const iframeHandle = instanceRef.mock.calls[0]?.[0];
		expect(iframeHandle).not.toBeNull();

		// The popup is blocked in jsdom, so the new instance's render fails.
		await commit(React.createElement(Wrapped, { ...props, context: "popup" }));
		await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce());
		expect(onError.mock.calls[0]?.[0]).toEqual(
			forgeFrameError("POPUP_BLOCKED"),
		);
		expect(instanceRef.mock.calls).toEqual([[iframeHandle], [null]]);
		expect(onRendered).toHaveBeenCalledOnce();
	});

	it("reports no error for prop changes after the host is destroyed", async () => {
		const { Wrapped } = createTitleComponent("react-destroyed-host");
		const instanceRef = React.createRef<ReactInstance>();
		const onError = vi.fn();
		const render = (title: string) =>
			commit(React.createElement(Wrapped, { title, instanceRef, onError }));
		await render("hello");
		const { host } = await harness.bootstrapIframeHost(container, definitions);
		await vi.waitFor(() => expect(instanceRef.current).not.toBeNull());
		const saved: unknown[] = [];
		instanceRef.current?.event.on("props", (props) => {
			saved.push(props);
		});

		harness.withHostGlobals(() => host.destroy());
		await harness.flushMessages();
		await render("first");
		await render("second");

		await vi.waitFor(() =>
			expect(saved).toEqual([{ title: "first" }, { title: "second" }]),
		);
		expect(onError).not.toHaveBeenCalled();
		expect(container.textContent).not.toContain("Error:");
		const next = harness.bootstrapHost(definitions);
		await expect(next?.ready).resolves.toEqual({ title: "second" });
	});

	it("closes through the handle, which clears instanceRef and calls onClose", async () => {
		const { Component, Wrapped } = createTitleComponent(
			"react-instance-ref-close",
		);
		const instanceRef = React.createRef<ReactInstance>();
		const onRendered = vi.fn();
		const onClose = vi.fn();
		await commit(
			React.createElement(Wrapped, {
				title: "hello",
				instanceRef,
				onRendered,
				onClose,
			}),
		);
		await harness.bootstrapIframeHost(container, definitions);
		await vi.waitFor(() => expect(onRendered).toHaveBeenCalledOnce());

		await React.act(async () => instanceRef.current?.close());
		expect(onClose).toHaveBeenCalledOnce();
		expect(instanceRef.current).toBeNull();
		expect(Component.instances).toHaveLength(0);
	});

	it("rejects a v1 second argument, a non-component and reserved prop names", () => {
		const Component = create({
			tag: "react-factory-arguments",
			url: "https://host.example.com/widget",
		});
		// @ts-expect-error the v1 second argument was removed; this checks the runtime error
		expect(() => createReactComponent(Component, { React })).toThrow(
			forgeFrameError("VALIDATION", "`react` peer dependency"),
		);
		// @ts-expect-error a plain function is not a component; this checks the runtime error
		expect(() => createReactComponent(() => null)).toThrow(
			forgeFrameError("VALIDATION", "component returned by create()"),
		);
		const Reserved = create({
			tag: "react-reserved-props",
			url: "https://host.example.com/widget",
			props: {
				onClose: prop.function({ args: [] }).optional(),
				instanceRef: prop.string().optional(),
			},
		});
		expect(() => createReactComponent(Reserved)).toThrow(
			forgeFrameError("VALIDATION", '"onClose", "instanceRef"'),
		);
		// React consumes `key` itself, so the wrapper could never forward it.
		const KeyProp = create({
			tag: "react-reserved-key",
			url: "https://host.example.com/widget",
			props: { key: prop.string() },
		});
		expect(() => createReactComponent(KeyProp)).toThrow(
			forgeFrameError("VALIDATION", '"key"'),
		);
	});

	it("lets the host keep one copy of an inline callback across parent re-renders", async () => {
		const callbackDefinitions = {
			onPaid: prop.function({ args: [], returns: prop.number() }),
		};
		const Wrapped = createReactComponent(
			create({
				tag: "react-inline-callback",
				url: "https://host.example.com/widget",
				props: callbackDefinitions,
			}),
		);
		const commitInline = (render: number) =>
			commit(React.createElement(Wrapped, { onPaid: () => render }));
		await commitInline(0);
		const { host, hostProps, iframe } = await harness.bootstrapIframeHost(
			container,
			callbackDefinitions,
		);
		await vi.waitFor(() => expect(iframe.style.visibility).toBe("visible"));
		const { onPaid } = hostProps;
		const updates = vi.fn();
		host.onProps(updates);

		for (const render of [1, 2, 3]) {
			await commitInline(render);
			await vi.waitFor(() => expect(updates).toHaveBeenCalledTimes(render));
			await harness.flushMessages();
			await expect(onPaid()).resolves.toBe(render);
		}
	});
});
