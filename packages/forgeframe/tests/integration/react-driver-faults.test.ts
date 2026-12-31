/**
 * Fault injection for `forgeframe/react` with real React DOM.
 *
 * A registered stand-in component returns instances whose `render()` and
 * `updateProps()` settle when each test says, so stale completions, failed
 * updates and remounts can be ordered exactly. Covers stale render and update
 * results after a `context` remount, prop sync stopping after a failed render,
 * updates committed during `render()`, a component that throws when called, a
 * throwing `instanceRef` callback, failed-update resync and single retries, an
 * `onError` that throws, and a reserved wrapper name declared as `undefined`.
 */

import { createReactComponent } from "forgeframe/react";
import * as React from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	clearRegisteredComponents,
	registerComponent,
} from "@/core/component-registry";
import { EventEmitter } from "@/events/emitter";
import { create } from "@/index";
import type { AnyComponent, ComponentEvents, ComponentInstance } from "@/types";
import { createDeferred } from "@/utils/promise";
import { forgeFrameError } from "../forgeframe-error";

/** A stand-in instance with the members the wrapper uses. */
function createFakeInstance(uid: string) {
	const emitter = new EventEmitter<ComponentEvents>();
	const render = createDeferred<void>();
	return {
		uid,
		exports: undefined,
		render: vi.fn(
			(_container: HTMLElement, _context?: string) => render.promise,
		),
		renderTask: render,
		updateProps: vi
			.fn<(props: Record<string, unknown>) => Promise<void>>()
			.mockResolvedValue(undefined),
		close: vi.fn(async () => emitter.emit("close", undefined)),
		focus: vi.fn(),
		resize: vi.fn(),
		show: vi.fn(),
		hide: vi.fn(),
		event: emitter,
		emitter,
	} satisfies ComponentInstance & Record<string, unknown>;
}

type FakeInstance = ReturnType<typeof createFakeInstance>;

describe("React driver fault injection", () => {
	let container: HTMLDivElement;
	let root: Root;
	let instances: FakeInstance[];
	let factory: AnyComponent;
	let Wrapped: React.ComponentType<Record<string, unknown>>;
	const tag = "react-fault-injection";

	beforeEach(() => {
		vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
		container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
		instances = [];
		factory = Object.assign(
			vi.fn(() => {
				const instance = createFakeInstance(`fake-${instances.length + 1}`);
				instances.push(instance);
				return instance;
			}),
			{ instances: [] },
		);
		registerComponent(factory, { tag, url: "https://host.example.com" });
		Wrapped = createReactComponent(factory);
	});

	afterEach(async () => {
		await React.act(async () => root.unmount());
		container.remove();
		clearRegisteredComponents();
	});

	async function commit(props: Record<string, unknown>): Promise<void> {
		await React.act(async () => {
			root.render(React.createElement(Wrapped, props));
		});
	}

	async function settle(run: () => void): Promise<void> {
		await React.act(async () => {
			run();
			await Promise.resolve();
		});
	}

	function instance(index: number): FakeInstance {
		const found = instances[index];
		if (!found) throw new Error(`Expected instance ${index}`);
		return found;
	}

	it("ignores a stale render rejection after a context remount", async () => {
		const onError = vi.fn();
		await commit({ amount: 1, context: "popup", onError });
		await commit({ amount: 1, context: "iframe", onError });
		expect(instance(0).close).toHaveBeenCalledOnce();
		expect(instance(1).render).toHaveBeenCalledWith(
			container.firstElementChild,
			"iframe",
		);

		await settle(() =>
			instance(0).renderTask.reject(new Error("stale render")),
		);

		expect(onError).not.toHaveBeenCalled();
		expect(container.textContent).toBe("");
	});

	it("ignores a render that resolves after unmount", async () => {
		const onRendered = vi.fn();
		const onError = vi.fn();
		const instanceRef = vi.fn();
		await commit({ amount: 1, onRendered, onError, instanceRef });
		await React.act(async () => root.unmount());
		// afterEach unmounts again, so it gets a fresh root.
		root = createRoot(container);
		expect(instance(0).close).toHaveBeenCalledOnce();

		await settle(() => instance(0).renderTask.resolve());

		expect(onRendered).not.toHaveBeenCalled();
		expect(onError).not.toHaveBeenCalled();
		expect(instanceRef).not.toHaveBeenCalledWith(
			expect.objectContaining({ uid: "fake-1" }),
		);
	});

	it("ignores a stale render success after a context remount", async () => {
		const onRendered = vi.fn();
		const instanceRef = vi.fn();
		await commit({ amount: 1, context: "popup", onRendered, instanceRef });
		await commit({ amount: 1, context: "iframe", onRendered, instanceRef });

		await settle(() => instance(0).renderTask.resolve());

		expect(onRendered).not.toHaveBeenCalled();
		expect(instanceRef).not.toHaveBeenCalledWith(
			expect.objectContaining({ uid: "fake-1" }),
		);

		await settle(() => instance(1).renderTask.resolve());

		expect(onRendered).toHaveBeenCalledOnce();
		expect(instanceRef).toHaveBeenLastCalledWith(
			expect.objectContaining({ uid: "fake-2" }),
		);
	});

	it("ignores a stale update result after a context remount and starts the new instance's queue fresh", async () => {
		const onError = vi.fn();
		await commit({ amount: 1, context: "iframe", onError });
		await settle(() => instance(0).renderTask.resolve());
		const staleUpdate = createDeferred<void>();
		instance(0).updateProps.mockReturnValueOnce(staleUpdate.promise);
		await commit({ amount: 2, context: "iframe", onError });
		expect(instance(0).updateProps).toHaveBeenCalledWith({ amount: 2 });

		await commit({ amount: 2, context: "popup", onError });
		await settle(() => staleUpdate.reject(new Error("stale update")));
		await settle(() => instance(1).renderTask.resolve());

		expect(onError).not.toHaveBeenCalled();
		expect(instance(1).updateProps).not.toHaveBeenCalled();
		await commit({ amount: 3, context: "popup", onError });
		expect(instance(1).updateProps).toHaveBeenCalledExactlyOnceWith({
			amount: 3,
		});
	});

	it("sends a commit made during render to the instance, which holds it until the render settles", async () => {
		await commit({ amount: 1 });
		await commit({ amount: 2 });

		expect(instance(0).updateProps).toHaveBeenCalledExactlyOnceWith({
			amount: 2,
		});
	});

	it("stops prop sync after a failed render and shows the error", async () => {
		const onError = vi.fn();
		const failure = new Error("render failed");
		await commit({ amount: 1, onError });
		await settle(() => instance(0).renderTask.reject(failure));

		expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
		expect(container.textContent).toBe("Error: render failed");
		await commit({ amount: 2, onError });
		expect(instance(0).updateProps).not.toHaveBeenCalled();
	});

	it.each(["boom", null, undefined, { code: 1 }])(
		"gives onError and shows an Error when the render rejects with %s",
		async (reason) => {
			const onError = vi.fn();
			await commit({ amount: 1, onError });
			await settle(() => instance(0).renderTask.reject(reason as never));

			const failure = expect.objectContaining({
				message: String(reason),
				cause: reason,
			});
			expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
			expect(onError.mock.calls[0]?.[0]).toBeInstanceOf(Error);
			expect(container.textContent).toBe(`Error: ${String(reason)}`);
		},
	);

	it("logs a callback's promise-like rejection without a catch method", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		const failure = new Error("thenable failure");
		await commit({
			amount: 1,
			onRendered: () => ({
				// biome-ignore lint/suspicious/noThenProperty: Exercise rejection from an intentional thenable.
				then: (_resolve: unknown, reject: (error: Error) => void) =>
					reject(failure),
			}),
		});
		await settle(() => instance(0).renderTask.resolve());
		await vi.waitFor(() =>
			expect(log).toHaveBeenCalledWith(
				"Error in React onRendered callback:",
				failure,
			),
		);
	});

	it("reports construction errors locally without unmounting sibling content", async () => {
		const failure = new Error("factory failed");
		vi.mocked(factory).mockImplementationOnce(() => {
			throw failure;
		});
		const onError = vi.fn();

		await React.act(async () => {
			root.render(
				React.createElement(
					"section",
					null,
					React.createElement("span", null, "Other application content"),
					React.createElement(Wrapped, { amount: 1, onError }),
				),
			);
		});

		expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
		expect(container.querySelector("span")?.textContent).toBe(
			"Other application content",
		);
		expect(container.textContent).toContain("Error: factory failed");
	});

	it("replaces the default error message with renderError, given the error", async () => {
		const failure = new Error("internal detail");
		const onError = vi.fn();
		Wrapped = createReactComponent(factory, {
			renderError: (error) =>
				React.createElement(
					"p",
					{ role: "alert" },
					error === failure ? "Payment is unavailable" : "unexpected error",
				),
		});
		await commit({ amount: 1, onError });
		await settle(() => instance(0).renderTask.reject(failure));

		expect(container.querySelector("[role=alert]")?.textContent).toBe(
			"Payment is unavailable",
		);
		expect(container.textContent).not.toContain("internal detail");
		expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
		// The red default presentation belongs to the default message only.
		const wrapper = container.firstElementChild as HTMLElement;
		expect(wrapper.style.color).toBe("");
	});

	it("keeps a new instance's iframe when a string from renderError is cleared", async () => {
		Wrapped = createReactComponent(factory, { renderError: () => "Try again" });
		await commit({ amount: 1, context: "popup", onError: vi.fn() });
		await settle(() => instance(0).renderTask.reject(new Error("blocked")));
		expect(container.textContent).toBe("Try again");

		vi.mocked(factory).mockImplementationOnce(() => {
			const next = createFakeInstance("recovered");
			next.render.mockImplementation((mount) => {
				mount.append(document.createElement("iframe"));
				return next.renderTask.promise;
			});
			instances.push(next);
			return next;
		});
		await commit({ amount: 1, context: "iframe", onError: vi.fn() });

		expect(container.textContent).toBe("");
		expect(container.querySelector("iframe")).not.toBeNull();
	});

	it.each([
		["null options", [null]],
		["a non-function renderError", [{ renderError: "text" }]],
		["an unknown option", [{ onFailure: () => null }]],
		["a third argument", [{}, {}]],
	])("rejects %s", (_label, extraArguments) => {
		const callLoosely = createReactComponent as (...args: unknown[]) => unknown;
		expect(() => callLoosely(factory, ...extraArguments)).toThrow(
			forgeFrameError("VALIDATION", "{ renderError }"),
		);
	});

	it("logs a failed prop update when onError is omitted", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		const failure = new Error("update rejected");
		await commit({ amount: 1 });
		await settle(() => instance(0).renderTask.resolve());
		instance(0).updateProps.mockRejectedValueOnce(failure);

		await commit({ amount: 2 });

		expect(log).toHaveBeenCalledExactlyOnceWith(
			"ForgeFrame React error without an onError handler:",
			failure,
		);
	});

	it("leaves a failed prop update to onError when it is supplied", async () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		const onError = vi.fn();
		const failure = new Error("update rejected");
		await commit({ amount: 1, onError });
		await settle(() => instance(0).renderTask.resolve());
		instance(0).updateProps.mockRejectedValueOnce(failure);

		await commit({ amount: 2, onError });

		expect(onError).toHaveBeenCalledExactlyOnceWith(failure);
		expect(log).not.toHaveBeenCalled();
	});

	it("treats a reserved name declared as undefined as omitted, as create() does", () => {
		const reservedTag = "react-fault-reserved-undefined";
		const Component = create({
			tag: reservedTag,
			url: "https://host.example.com",
			// @ts-expect-error a JavaScript create() call can leave a definition undefined; it counts as omitted
			props: { onClose: undefined },
		});
		try {
			expect(() => createReactComponent(Component)).not.toThrow();
		} finally {
			clearRegisteredComponents();
		}
	});

	it("logs a throwing instanceRef callback and still calls onRendered and onClose", async () => {
		const refError = new Error("ref failed");
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		const instanceRef = vi.fn(() => {
			throw refError;
		});
		const onRendered = vi.fn();
		const onClose = vi.fn();
		await commit({ amount: 1, instanceRef, onRendered, onClose });

		await settle(() => instance(0).renderTask.resolve());
		expect(instanceRef).toHaveBeenLastCalledWith(
			expect.objectContaining({ uid: "fake-1" }),
		);
		expect(onRendered).toHaveBeenCalledOnce();

		await settle(() => instance(0).emitter.emit("close", undefined));
		expect(instanceRef).toHaveBeenLastCalledWith(null);
		expect(onClose).toHaveBeenCalledOnce();
		expect(log.mock.calls).toEqual([
			["Error in React instanceRef callback:", refError],
			["Error in React instanceRef callback:", refError],
		]);
	});

	it("does not give a new instanceRef the handle of an instance its old ref closed", async () => {
		const oldRef = vi.fn((handle: { close(): void } | null) => {
			if (handle === null) void instance(0).close();
		});
		await commit({ amount: 1, instanceRef: oldRef });
		await settle(() => instance(0).renderTask.resolve());

		const newRef = vi.fn();
		await commit({ amount: 1, instanceRef: newRef });

		expect(instance(0).close).toHaveBeenCalledOnce();
		expect(newRef).not.toHaveBeenCalledWith(
			expect.objectContaining({ uid: "fake-1" }),
		);
	});

	describe("prop synchronization", () => {
		beforeEach(async () => {
			await commit({ amount: 1 });
			await settle(() => instance(0).renderTask.resolve());
		});

		it("resyncs the last acknowledged snapshot after a failed update", async () => {
			const onError = vi.fn();
			const updateError = new Error("host sync failed");
			instance(0).updateProps.mockRejectedValueOnce(updateError);

			await commit({ amount: 2, onError });
			expect(onError).toHaveBeenCalledExactlyOnceWith(updateError);

			await commit({ amount: 1, onError });
			expect(instance(0).updateProps).toHaveBeenNthCalledWith(2, {
				amount: 1,
			});
			await commit({ amount: 1, onError });
			expect(instance(0).updateProps).toHaveBeenCalledTimes(2);
		});

		it("continues queued updates when onError throws", async () => {
			const updateError = new Error("first update failed");
			const observerError = new Error("observer failed");
			const log = vi.spyOn(console, "error").mockImplementation(() => {});
			const onError = vi.fn(() => {
				throw observerError;
			});
			const firstUpdate = createDeferred<void>();
			instance(0).updateProps.mockReturnValueOnce(firstUpdate.promise);

			await commit({ amount: 2, onError });
			await commit({ amount: 3, onError });
			await settle(() => firstUpdate.reject(updateError));

			expect(instance(0).updateProps.mock.calls).toEqual([
				[{ amount: 2 }],
				[{ amount: 3 }],
			]);
			expect(onError).toHaveBeenCalledExactlyOnceWith(updateError);
			expect(log).toHaveBeenCalledWith(
				"Error in React onError callback:",
				observerError,
			);
		});

		it("retries an identical commit made while its update is in flight, once", async () => {
			const onError = vi.fn();
			const updateError = new Error("first update failed");
			const firstUpdate = createDeferred<void>();
			instance(0).updateProps.mockReturnValueOnce(firstUpdate.promise);

			await commit({ amount: 2, onError });
			await commit({ amount: 2, onError, className: "same-props" });
			expect(instance(0).updateProps).toHaveBeenCalledOnce();

			await settle(() => firstUpdate.reject(updateError));
			expect(instance(0).updateProps.mock.calls).toEqual([
				[{ amount: 2 }],
				[{ amount: 2 }],
			]);
			expect(onError).toHaveBeenCalledExactlyOnceWith(updateError);
			await commit({ amount: 2, onError });
			expect(instance(0).updateProps).toHaveBeenCalledTimes(2);
		});

		it("retries an identical commit made while its update is queued, once", async () => {
			const onError = vi.fn();
			const queuedError = new Error("queued update failed");
			const firstUpdate = createDeferred<void>();
			instance(0)
				.updateProps.mockReturnValueOnce(firstUpdate.promise)
				.mockRejectedValueOnce(queuedError);

			await commit({ amount: 2, onError });
			await commit({ amount: 3, onError });
			await commit({ amount: 3, onError, className: "same-props" });
			expect(instance(0).updateProps).toHaveBeenCalledOnce();

			await settle(() => firstUpdate.resolve());
			expect(instance(0).updateProps.mock.calls).toEqual([
				[{ amount: 2 }],
				[{ amount: 3 }],
				[{ amount: 3 }],
			]);
			expect(onError).toHaveBeenCalledExactlyOnceWith(queuedError);
			await commit({ amount: 3, onError });
			expect(instance(0).updateProps).toHaveBeenCalledTimes(3);
		});

		it("stops resubmitting a snapshot whose retry failed too, until the props change", async () => {
			const onError = vi.fn();
			instance(0).updateProps.mockRejectedValue(new Error("always fails"));

			for (const className of ["a", "b", "c", "d"])
				await commit({ amount: 2, onError, className });
			expect(instance(0).updateProps).toHaveBeenCalledTimes(2);
			expect(onError).toHaveBeenCalledTimes(2);

			instance(0).updateProps.mockResolvedValue(undefined);
			await commit({ amount: 3, onError });
			await commit({ amount: 2, onError });
			expect(instance(0).updateProps.mock.calls.slice(2)).toEqual([
				[{ amount: 3 }],
				[{ amount: 2 }],
			]);
		});

		it("does not grant another retry to a commit made while the retry is in flight", async () => {
			const onError = vi.fn();
			const retry = createDeferred<void>();
			instance(0)
				.updateProps.mockRejectedValueOnce(new Error("first"))
				.mockReturnValueOnce(retry.promise);

			await commit({ amount: 2, onError });
			await commit({ amount: 2, onError, className: "retry" });
			await commit({ amount: 2, onError, className: "during-retry" });
			await settle(() => retry.reject(new Error("second")));

			expect(instance(0).updateProps).toHaveBeenCalledTimes(2);
			expect(onError).toHaveBeenCalledTimes(2);
		});

		it("retries an identical snapshot after its earlier update failed", async () => {
			const onError = vi.fn();
			const updateError = new Error("retry update");
			instance(0).updateProps.mockRejectedValueOnce(updateError);

			await commit({ amount: 2, onError });
			await commit({ amount: 2, onError, className: "same-props" });

			expect(instance(0).updateProps.mock.calls).toEqual([
				[{ amount: 2 }],
				[{ amount: 2 }],
			]);
			expect(onError).toHaveBeenCalledExactlyOnceWith(updateError);
		});
	});
});
