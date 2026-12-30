/**
 * Props are checked again after each user callback that could have changed them.
 *
 * Callbacks receive the live prop objects, so a callback can change a nested
 * value after its schema accepted it. Each test changes a value (or closes the
 * instance) from inside one callback and checks that nothing later uses it.
 */
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { z } from "zod";
import { create, prop } from "@/index";
import { forgeFrameError } from "../forgeframe-error";
import { requireValue } from "../require-value";
import {
	createIframeIntegrationHarness,
	createPopupIntegrationHarness,
} from "./helpers";

const URL_BASE = "https://host.example.com/widget";
const PLAN_REJECTED = forgeFrameError("VALIDATION", "Unknown plan");

/** A plan whose name must be "free" or "pro". */
const planSchema = z.object({
	name: z
		.string()
		.refine((name) => name === "free" || name === "pro", "Unknown plan"),
});

/** Changes a checked plan to a name that its schema rejects. */
function corrupt(plan: { name: string }): void {
	plan.name = "admin";
}

function mountContainer(): HTMLElement {
	const container = document.createElement("div");
	document.body.append(container);
	return container;
}

describe("Prop rechecks while rendering", () => {
	it("does not render once the caller changed an input to a value its schema rejects", async () => {
		createIframeIntegrationHarness();
		// The schema copies the plan, so its checked output stays valid.
		const plan = { name: "free" };
		const url = vi.fn(() => URL_BASE);
		const instance = create({
			tag: "recheck-render-input",
			url,
			hostOrigins: "https://host.example.com",
			props: { plan: planSchema },
		})({ plan });
		corrupt(plan);

		await expect(instance.render(mountContainer())).rejects.toThrow(
			PLAN_REJECTED,
		);
		expect(url).not.toHaveBeenCalled();
	});

	it("does not pass a value that validate changed to the url function", async () => {
		createIframeIntegrationHarness();
		const url = vi.fn(() => URL_BASE);
		const instance = create({
			tag: "recheck-after-validate",
			url,
			hostOrigins: "https://host.example.com",
			props: { plan: planSchema },
			validate: ({ props }) => corrupt(props.plan),
		})({ plan: { name: "free" } });
		const container = mountContainer();

		await expect(instance.render(container)).rejects.toThrow(PLAN_REJECTED);
		expect(url).not.toHaveBeenCalled();
		expect(container.children).toHaveLength(0);
	});

	it("does not pass a value that a render listener changed to the dimensions function", async () => {
		createIframeIntegrationHarness();
		let plan: { name: string } | undefined;
		const dimensions = vi.fn(() => ({ width: 100, height: 100 }));
		const instance = create({
			tag: "recheck-after-render-event",
			url: URL_BASE,
			props: { plan: planSchema },
			validate: ({ props }) => {
				plan = props.plan;
			},
			dimensions,
		})({ plan: { name: "free" } });
		instance.event.on("render", () => {
			if (plan) corrupt(plan);
		});
		const container = mountContainer();

		await expect(instance.render(container)).rejects.toThrow(PLAN_REJECTED);
		expect(dimensions).not.toHaveBeenCalled();
		expect(container.children).toHaveLength(0);
	});

	it.each(["iframe", "popup"] as const)(
		"does not use a value that the dimensions function changed in a %s",
		async (context) => {
			const harness = createPopupIntegrationHarness();
			const attributes = vi.fn(() => ({}));
			const instance = create({
				tag: "recheck-after-dimensions",
				url: URL_BASE,
				context,
				props: { plan: { schema: planSchema, queryParam: true } },
				attributes,
				dimensions: (props) => {
					corrupt(props.plan);
					return { width: 100, height: 100 };
				},
			})({ plan: { name: "free" } });
			const container = mountContainer();

			await expect(instance.render(container)).rejects.toThrow(PLAN_REJECTED);
			expect(attributes).not.toHaveBeenCalled();
			expect(harness.getLastPopupOpen()).toBeNull();
			expect(container.children).toHaveLength(0);
		},
	);

	it("does not open a popup once popupFeatures changed a value", async () => {
		const harness = createPopupIntegrationHarness();
		const popupPrerenderTemplate = vi.fn(() => null);
		const instance = create({
			tag: "recheck-after-popup-features",
			url: URL_BASE,
			context: "popup",
			props: { plan: planSchema },
			popupPrerenderTemplate,
			popupFeatures: (props) => {
				corrupt(props.plan);
				return { left: 10 };
			},
		})({ plan: { name: "free" } });

		await expect(instance.render(mountContainer())).rejects.toThrow(
			PLAN_REJECTED,
		);
		expect(popupPrerenderTemplate).not.toHaveBeenCalled();
		expect(harness.getLastPopupOpen()).toBeNull();
	});

	it.each(["iframe", "popup"] as const)(
		"does not send a value that a template changed in the initial request of a %s",
		async (context) => {
			const harness = createPopupIntegrationHarness();
			const navigate = vi.spyOn(HTMLIFrameElement.prototype, "src", "set");
			onTestFinished(() => navigate.mockRestore());
			const instance = create({
				tag: "recheck-after-template",
				url: URL_BASE,
				context,
				props: { plan: { schema: planSchema, queryParam: true } },
				containerTemplate: ({ props, doc }) => {
					corrupt(props.plan);
					return doc.createElement("div");
				},
			})({ plan: { name: "free" } });

			await expect(instance.render(mountContainer())).rejects.toThrow(
				PLAN_REJECTED,
			);
			expect(harness.getLastPopupOpen()).toBeNull();
			// Teardown sets about:blank; nothing else navigated the iframe.
			expect(
				navigate.mock.calls.filter(([url]) => url !== "about:blank"),
			).toEqual([]);
		},
	);

	it("does not POST a value that encoding a query parameter changed", async () => {
		const harness = createIframeIntegrationHarness();
		let plan: { name: string } | undefined;
		const reference = {
			toJSON: () => {
				if (plan) corrupt(plan);
				return "reference";
			},
		};
		const instance = create({
			tag: "recheck-after-query-encoding",
			url: URL_BASE,
			props: {
				reference: { schema: prop.any<object>(), queryParam: true },
				plan: { schema: planSchema, bodyParam: true },
			},
			containerTemplate: ({ props, doc }) => {
				plan = props.plan;
				return doc.createElement("div");
			},
		})({ reference, plan: { name: "free" } });

		await expect(instance.render(mountContainer())).rejects.toThrow(
			PLAN_REJECTED,
		);
		expect(harness.getLastFormSubmission()).toBeNull();
	});

	it("does not send a host a value that changed after its page started loading", async () => {
		const harness = createIframeIntegrationHarness();
		let plan: { name: string } | undefined;
		const instance = create({
			tag: "recheck-at-bootstrap",
			url: URL_BASE,
			props: { plan: planSchema },
			validate: ({ props }) => {
				plan = props.plan;
			},
		})({ plan: { name: "free" } });
		const container = mountContainer();
		const rendering = instance.render(container);
		void rendering.catch(() => undefined);
		const iframe = await harness.waitForIframe(container);
		harness.attachHostToIframe(iframe);
		await vi.waitFor(() => expect(iframe.src).toBe(URL_BASE));
		if (plan) corrupt(plan);

		const host = requireValue(harness.bootstrapHost());
		await expect(host.ready).rejects.toThrow("Unknown plan");
		await expect(rendering).rejects.toThrow(PLAN_REJECTED);
	});
});

describe("Prop rechecks before templates", () => {
	/** Component options whose callbacks record that they read the props. */
	function propReaders() {
		const reads: string[] = [];
		return {
			reads,
			options: {
				attributes: () => {
					reads.push("attributes");
					return {};
				},
				style: () => {
					reads.push("style");
					return {};
				},
				prerenderTemplate: () => {
					reads.push("prerenderTemplate");
					return null;
				},
				containerTemplate: () => {
					reads.push("containerTemplate");
					return null;
				},
			},
		};
	}

	it.each([
		["iframe", "iframe", undefined],
		["popup", "popup", undefined],
		["popup chosen by render()", "iframe", "popup"],
	] as const)(
		"does not pass a value that a render listener changed to a template: %s",
		async (_name, context, renderContext) => {
			const harness = createPopupIntegrationHarness();
			const { reads, options } = propReaders();
			const plan = { name: "free" };
			const instance = create({
				...options,
				tag: "recheck-before-templates",
				url: URL_BASE,
				context,
				dimensions: { width: 100, height: 100 },
				props: { plan: planSchema },
			})({ plan });
			instance.event.on("render", () => corrupt(plan));
			const container = mountContainer();

			await expect(instance.render(container, renderContext)).rejects.toThrow(
				PLAN_REJECTED,
			);
			expect(reads).toEqual([]);
			expect(harness.getLastPopupOpen()).toBeNull();
			expect(container.children).toHaveLength(0);
		},
	);

	it.each(["iframe", "popup"] as const)(
		"does not pass a value that the url function changed to a template of a %s",
		async (context) => {
			const harness = createPopupIntegrationHarness();
			const { reads, options } = propReaders();
			const rendering = vi.fn();
			const instance = create({
				...options,
				tag: "recheck-after-url",
				url: (props) => {
					corrupt(props.plan);
					return URL_BASE;
				},
				hostOrigins: "https://host.example.com",
				context,
				dimensions: { width: 100, height: 100 },
				props: { plan: planSchema },
			})({ plan: { name: "free" } });
			instance.event.on("render", rendering);
			const container = mountContainer();

			await expect(instance.render(container)).rejects.toThrow(PLAN_REJECTED);
			expect(rendering).toHaveBeenCalledOnce();
			expect(reads).toEqual([]);
			expect(harness.getLastPopupOpen()).toBeNull();
			expect(container.children).toHaveLength(0);
		},
	);

	it.each(["iframe", "popup"] as const)(
		"rejects a value that validate changed before the render event of a %s, so it can retry",
		async (context) => {
			createPopupIntegrationHarness();
			const { reads, options } = propReaders();
			const rendering = vi.fn();
			const instance = create({
				...options,
				tag: "recheck-static-url",
				url: URL_BASE,
				context,
				props: { plan: planSchema },
				validate: ({ props }) => corrupt(props.plan),
			})({ plan: { name: "free" } });
			instance.event.on("render", rendering);

			// A closed instance would reject the second attempt as closed.
			for (let attempt = 0; attempt < 2; attempt += 1) {
				await expect(instance.render(mountContainer())).rejects.toThrow(
					PLAN_REJECTED,
				);
			}
			expect(rendering).not.toHaveBeenCalled();
			expect(reads).toEqual([]);
		},
	);

	it("does not call the url function once a schema changed an input that was already checked", async () => {
		createIframeIntegrationHarness();
		const plan = { name: "free" };
		let rendering = false;
		const url = vi.fn(() => URL_BASE);
		const instance = create({
			tag: "recheck-before-url",
			url,
			hostOrigins: "https://host.example.com",
			props: {
				plan: planSchema,
				// Checked after `plan`, so only another recheck can see its change.
				step: z.number().refine(() => {
					if (rendering) corrupt(plan);
					return true;
				}),
			},
		})({ plan, step: 1 });
		rendering = true;

		await expect(instance.render(mountContainer())).rejects.toThrow(
			PLAN_REJECTED,
		);
		expect(url).not.toHaveBeenCalled();
	});

	it("checks props once before the render event and once more before attributes when no callback ran", async () => {
		createIframeIntegrationHarness();
		const check = vi.fn(() => true);
		const checks: Record<string, number> = {};
		const instance = create({
			tag: "recheck-render-skipped",
			url: URL_BASE,
			dimensions: { width: 100, height: 100 },
			props: { step: z.number().refine(check) },
			attributes: () => {
				checks.attributes = check.mock.calls.length;
				// Nothing after this point matters to the test.
				throw new Error("stop");
			},
		})({ step: 1 });
		instance.event.on("render", () => {
			checks.render = check.mock.calls.length;
		});
		check.mockClear();

		await expect(instance.render(mountContainer())).rejects.toThrow("stop");
		// Each check runs the schema on the supplied value and on its own output.
		expect(checks).toEqual({ render: 2, attributes: 4 });
	});
});

describe("Prop rechecks while updating", () => {
	it("rejects an update when a transform changed another prop", async () => {
		const harness = createIframeIntegrationHarness();
		// The host accepts any plan, so only the consumer can refuse it.
		const definitions = { plan: prop.any(), step: prop.number() };
		let plan: { name: string } | undefined;
		const instance = create({
			tag: "recheck-after-transform",
			url: URL_BASE,
			props: {
				plan: planSchema,
				step: z.number().transform((step) => {
					if (step === 2 && plan) corrupt(plan);
					return step;
				}),
			},
			validate: ({ props }) => {
				plan = props.plan;
			},
		})({ plan: { name: "free" }, step: 1 });
		const { hostProps } = await harness.renderHost(instance, definitions);
		const updated = vi.fn();
		instance.event.on("props", updated);

		await expect(instance.updateProps({ step: 2 })).rejects.toThrow(
			PLAN_REJECTED,
		);
		expect(updated).not.toHaveBeenCalled();
		expect(hostProps).toEqual({ plan: { name: "free" }, step: 1 });

		// Supplying a valid plan again repairs the instance.
		await instance.updateProps({ plan: { name: "pro" }, step: 3 });
		expect(hostProps).toEqual({ plan: { name: "pro" }, step: 3 });
	});

	it("rejects an update when the caller changed another prop's input", async () => {
		// The schema copies the plan, so its checked output stays valid.
		const plan = { name: "free" };
		const instance = create({
			tag: "recheck-update-input",
			url: URL_BASE,
			props: { plan: planSchema, step: prop.number() },
		})({ plan, step: 1 });
		const updated = vi.fn();
		instance.event.on("props", updated);
		corrupt(plan);

		await expect(instance.updateProps({ step: 2 })).rejects.toThrow(
			PLAN_REJECTED,
		);
		expect(updated).not.toHaveBeenCalled();
	});

	it.each(["validate", "url"] as const)(
		"rejects an update when %s puts an undefined entry into an array",
		async (callback) => {
			const harness = createIframeIntegrationHarness();
			const definitions = {
				items: prop.array(prop.string().optional()),
				step: prop.number(),
			};
			const change = (
				name: string,
				props: { items: (string | undefined)[]; step: number },
			) => {
				if (name === callback && props.step === 2) props.items.push(undefined);
			};
			const instance = create({
				tag: "recheck-update-array",
				url: (props) => {
					change("url", props);
					return URL_BASE;
				},
				hostOrigins: "https://host.example.com",
				props: definitions,
				validate: ({ props }) => change("validate", props),
			})({ items: ["a"], step: 1 });
			const { hostProps } = await harness.renderHost(instance, definitions);

			await expect(
				instance.updateProps({ items: ["b"], step: 2 }),
			).rejects.toThrow(
				forgeFrameError("VALIDATION", "Cannot serialize undefined array entry"),
			);
			expect(hostProps).toEqual({ items: ["a"], step: 1 });

			// The rejected values were not kept.
			await instance.updateProps({ step: 3 });
			expect(hostProps).toEqual({ items: ["a"], step: 3 });
		},
	);

	it.each(["validate", "url"] as const)(
		"rejects an update when %s changed a prop to a value its schema rejects",
		async (callback) => {
			const harness = createIframeIntegrationHarness();
			const pick = vi.fn(async (value: string) => `first:${value}`);
			// The host accepts any plan, so only the consumer can refuse it.
			const definitions = {
				plan: prop.any<{ name: string }>(),
				onPick: prop.function({
					args: [prop.string()],
					returns: prop.string(),
				}),
				step: prop.number(),
			};
			const change = (
				name: string,
				props: { plan: { name: string }; step: number },
			) => {
				if (name === callback && props.step === 2) corrupt(props.plan);
			};
			const instance = create({
				tag: "recheck-update-callback",
				url: (props) => {
					change("url", props);
					return URL_BASE;
				},
				hostOrigins: "https://host.example.com",
				props: { ...definitions, plan: planSchema },
				validate: ({ props }) => change("validate", props),
			})({ plan: { name: "free" }, onPick: pick, step: 1 });
			const { hostProps } = await harness.renderHost(instance, definitions);
			const firstPick = hostProps.onPick;
			const updated = vi.fn();
			instance.event.on("props", updated);
			const secondPick = vi.fn(async (value: string) => `second:${value}`);

			const [rejected, queued] = await Promise.allSettled([
				instance.updateProps({
					plan: { name: "pro" },
					onPick: secondPick,
					step: 2,
				}),
				instance.updateProps({ step: 3 }),
			]);

			expect(rejected).toEqual({ status: "rejected", reason: PLAN_REJECTED });
			expect(queued.status).toBe("fulfilled");
			// The queued update starts from the props before the rejected one.
			expect(updated).toHaveBeenCalledTimes(1);
			expect(updated).toHaveBeenCalledWith({
				plan: { name: "free" },
				onPick: pick,
				step: 3,
			});
			expect(hostProps).toMatchObject({ plan: { name: "free" }, step: 3 });
			expect(hostProps.onPick).toBe(firstPick);
			await expect(firstPick("a")).resolves.toBe("first:a");
			expect(secondPick).not.toHaveBeenCalled();
		},
	);

	it.each(["validate", "url"] as const)(
		"rejects an update before render when %s changed a prop that the update left out",
		async (callback) => {
			createIframeIntegrationHarness();
			const change = (
				name: string,
				props: { plan: { name: string }; step: number },
			) => {
				if (name === callback && props.step === 2) corrupt(props.plan);
			};
			const instance = create({
				tag: "recheck-update-other-prop",
				// Each component has one callback, so each recheck is needed.
				...(callback === "url"
					? {
							url: (props: { plan: { name: string }; step: number }) => {
								change("url", props);
								return URL_BASE;
							},
							hostOrigins: "https://host.example.com",
						}
					: {
							url: URL_BASE,
							validate: ({
								props,
							}: {
								props: { plan: { name: string }; step: number };
							}) => change("validate", props),
						}),
				props: { plan: planSchema, step: prop.number() },
			})({ plan: { name: "free" }, step: 1 });
			const updated = vi.fn();
			instance.event.on("props", updated);

			await expect(instance.updateProps({ step: 2 })).rejects.toThrow(
				PLAN_REJECTED,
			);
			expect(updated).not.toHaveBeenCalled();

			// Supplying a valid plan again repairs the instance.
			await instance.updateProps({ plan: { name: "pro" }, step: 3 });
			expect(updated).toHaveBeenCalledExactlyOnceWith({
				plan: { name: "pro" },
				step: 3,
			});
		},
	);

	it("does not pass a value that validate changed to the url function of an update", async () => {
		createIframeIntegrationHarness();
		const url = vi.fn(() => URL_BASE);
		const instance = create({
			tag: "recheck-update-before-url",
			url,
			hostOrigins: "https://host.example.com",
			props: { plan: planSchema },
			validate: ({ props }) => corrupt(props.plan),
		})({ plan: { name: "free" } });

		await expect(
			instance.updateProps({ plan: { name: "pro" } }),
		).rejects.toThrow(PLAN_REJECTED);
		expect(url).not.toHaveBeenCalled();
	});

	it("does not check an updated prop again when no validate or url function ran", async () => {
		createIframeIntegrationHarness();
		const check = vi.fn(() => true);
		const instance = create({
			tag: "recheck-update-skipped",
			url: URL_BASE,
			props: { step: z.number().refine(check) },
		})({ step: 1 });
		check.mockClear();

		await instance.updateProps({ step: 2 });
		// Once on the supplied value and once on the schema's own output.
		expect(check).toHaveBeenCalledTimes(2);
	});

	it.each(["validate", "url"] as const)(
		"delivers a change by %s that the schema accepts",
		async (callback) => {
			const harness = createIframeIntegrationHarness();
			const definitions = {
				plan: planSchema,
				label: prop.string().trim(),
				step: z.coerce.number(),
			};
			const change = (
				name: string,
				props: { plan: { name: string }; label: string; step: number },
			) => {
				if (name !== callback || props.step !== 2) return;
				props.plan.name = "pro";
				props.label = "changed";
			};
			const instance = create({
				tag: "recheck-update-accepted",
				url: (props) => {
					change("url", props);
					return URL_BASE;
				},
				hostOrigins: "https://host.example.com",
				props: definitions,
				validate: ({ props }) => change("validate", props),
			})({ plan: { name: "free" }, label: "first", step: 1 });
			const { hostProps } = await harness.renderHost(instance, definitions);

			await instance.updateProps({
				plan: { name: "free" },
				label: "  second  ",
				step: "2",
			});
			expect(hostProps).toEqual({
				plan: { name: "pro" },
				label: "changed",
				step: 2,
			});
		},
	);
});

describe("Closing from a callback", () => {
	it.each([
		["a schema", "schema", ["schema"]],
		["validate", "validate", ["schema", "validate"]],
		["the url function", "url", ["schema", "validate", "url"]],
	] as const)(
		"runs no later callback of a render that %s closes",
		async (_name, closer, expected) => {
			createIframeIntegrationHarness();
			const calls: string[] = [];
			let armed = false;
			const run = (name: string) => {
				if (!armed) return;
				if (!calls.includes(name)) calls.push(name);
				if (name === closer) void instance.close();
			};
			const instance = create({
				tag: "close-in-render-callback",
				url: () => {
					run("url");
					return URL_BASE;
				},
				hostOrigins: "https://host.example.com",
				props: {
					step: z.number().refine(() => {
						run("schema");
						return true;
					}),
				},
				validate: () => run("validate"),
			})({ step: 1 });
			instance.event.on("render", () => run("render"));
			armed = true;
			const container = mountContainer();

			await expect(instance.render(container)).rejects.toThrow(
				forgeFrameError("CANCELLED", "was closed before rendering completed"),
			);
			expect(calls).toEqual(expected);
			expect(container.children).toHaveLength(0);
		},
	);

	it.each(["validate", "url"] as const)(
		"rejects an update that %s closes with CLOSED, before any later check",
		async (closer) => {
			const harness = createIframeIntegrationHarness();
			const definitions = {
				step: prop.number(),
				items: prop.array(prop.string().optional()),
			};
			const run = (name: string, step: number) => {
				if (name === closer && step === 2) void instance.close();
			};
			const instance = create({
				tag: "close-in-update-callback",
				url: (props) => {
					run("url", props.step);
					return URL_BASE;
				},
				hostOrigins: "https://host.example.com",
				props: definitions,
				validate: ({ props }) => run("validate", props.step),
			})({ step: 1, items: [] });
			const { hostProps } = await harness.renderHost(instance, definitions);
			const updated = vi.fn();
			instance.event.on("props", updated);

			// The transport check would reject this array with VALIDATION.
			await expect(
				instance.updateProps({ step: 2, items: [undefined] }),
			).rejects.toThrow(
				forgeFrameError(
					"CLOSED",
					"Cannot update props after the component has closed",
				),
			);
			expect(updated).not.toHaveBeenCalled();
			expect(hostProps.step).toBe(1);
		},
	);

	it("does not check props again for a render closed while it waits for an earlier update", async () => {
		createIframeIntegrationHarness();
		const check = vi.fn(() => true);
		const instance = create({
			tag: "close-before-render-starts",
			url: URL_BASE,
			props: { step: z.number().refine(check) },
		})({ step: 1 });
		const update = instance.updateProps({ step: 2 });
		const rendering = instance.render(mountContainer());
		void rendering.catch(() => undefined);
		const closing = instance.close();
		check.mockClear();

		await expect(rendering).rejects.toThrow(
			forgeFrameError("CANCELLED", "was closed before rendering completed"),
		);
		await Promise.all([closing, update]);
		expect(check).not.toHaveBeenCalled();
	});

	it("does not encode props for a host once a schema closes the instance", async () => {
		const harness = createIframeIntegrationHarness();
		const encode = vi.fn(() => "encoded");
		let armed = false;
		const instance = create({
			tag: "close-at-bootstrap",
			url: URL_BASE,
			props: {
				custom: prop.any<object>(),
				step: z.number().refine(() => {
					if (armed) void instance.close();
					return true;
				}),
			},
		})({ custom: { toJSON: encode }, step: 1 });
		const container = mountContainer();
		const rendering = instance.render(container);
		void rendering.catch(() => undefined);
		const iframe = await harness.waitForIframe(container);
		harness.attachHostToIframe(iframe);
		await vi.waitFor(() => expect(iframe.src).toBe(URL_BASE));
		armed = true;

		const host = requireValue(harness.bootstrapHost());
		void host.ready.catch(() => undefined);
		await expect(rendering).rejects.toThrow(
			forgeFrameError("CANCELLED", "was closed before rendering completed"),
		);
		await harness.flushMessages();
		expect(encode).not.toHaveBeenCalled();
	});
});
