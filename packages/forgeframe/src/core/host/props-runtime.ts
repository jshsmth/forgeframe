/**
 * @packageDocumentation
 * Host props state and reconciliation helpers.
 *
 * @remarks
 * This internal module owns the live props object, reserved name filtering,
 * bootstrap validation, live prop reconciliation, and the stable functions the
 * host holds for top-level callback props.
 */

import { createForwardingWrapper } from "../../communication/bridge";
import type { CallableFunction } from "../../communication/types";
import { EVENT } from "../../constants";
import { EMPTY_PROP_DEFINITIONS } from "../../props/definitions";
import {
	applyMissingDefaults,
	createDeliveryTarget,
	getDeliveredPropDefinitions,
	selectExpectedFields,
	validateNormalizedProps,
} from "../../props/normalize";
import { deserializeProps } from "../../props/serialize";
import type { SerializedProps } from "../../props/types";
import type { PropsDefinition } from "../../types/props";
import type { RemoteValue } from "../../types/runtime";
import type { HostBootstrapData } from "../../window/types";
import { toValidationFailure } from "./handshake-failure";
import { receiveLocalDefault } from "./local-defaults";
import { RESERVED_PROP_NAMES } from "./reserved-props";
import type { HostPropDefinitions, HostPropsRuntimeOptions } from "./types";

/** Drops fields no host receives, such as a `then` from an unchecked consumer. */
function omitReservedPropNames<P extends Record<string, unknown>>(props: P): P {
	const kept: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(props)) {
		if (!RESERVED_PROP_NAMES.has(key)) kept[key] = value;
	}
	return kept as P;
}

export class HostPropsRuntime<P extends Record<string, unknown>> {
	/** The live props object `ready` resolves to; its identity never changes. */
	public readonly props = {} as RemoteValue<P>;

	/** Subscribers, each with a token that identifies its current registration. */
	readonly #propsHandlers = new Map<(props: RemoteValue<P>) => void, object>();
	/** The committed snapshot's remote wrapper for each top-level callback prop. */
	#committedCallbacks = new Map<string, CallableFunction>();
	/**
	 * The one function the host holds per top-level callback prop. Entries stay
	 * after the prop is removed, so a saved copy works again when it returns.
	 */
	readonly #stableCallbacks = new Map<string, CallableFunction>();
	#initialized = false;
	#pendingBootstrapProps: SerializedProps | null = null;
	/** This host's own origin, read once when the host starts. */
	readonly #hostOrigin = window.location.origin;
	/** Definitions of the props this host expects, selected on first use. */
	#deliveredPropDefinitions?: Partial<PropsDefinition<P>>;

	/**
	 * @param propDefinitions - The host's definitions, or `"unchecked"` for a
	 * tag-agnostic host without `props`, which accepts every field unchecked
	 */
	constructor(
		private readonly propDefinitions: HostPropDefinitions<P>,
		private options: HostPropsRuntimeOptions,
	) {}

	/**
	 * Completes bootstrap using any newer acknowledged props received while it was pending.
	 * The selected snapshot is validated against the host definitions.
	 * Subscribers are notified once.
	 */
	applyBootstrap(data: HostBootstrapData): void {
		// An acknowledged PROPS update can arrive before this response. Preserve
		// that newer snapshot.
		const nextProps = this.#commitSerializedProps(
			this.#pendingBootstrapProps ?? data.props,
		);
		this.#initialized = true;
		this.#pendingBootstrapProps = null;
		this.#notifyPropsHandlers(nextProps);
	}

	/**
	 * Validates and commits a wire snapshot before notifying subscribers.
	 * Stale keys are removed while the live props object keeps its identity.
	 * Validation failure preserves the current prop snapshot and emits an error.
	 * An update acknowledged before bootstrap completes is published by bootstrap.
	 */
	applySerializedProps(serializedProps: SerializedProps): { success: true } {
		const nextProps = this.#commitSerializedProps(serializedProps);
		if (this.#initialized) this.#notifyPropsHandlers(nextProps);
		return { success: true };
	}

	/**
	 * Validates and commits one wire snapshot, reporting a rejection as a host
	 * error. The `error` event and the thrown error (which rejects `ready` during
	 * bootstrap) are the same `ForgeFrameError`.
	 */
	#commitSerializedProps(serializedProps: SerializedProps): RemoteValue<P> {
		try {
			const definitions = this.#expectedDefinitions();
			const received = applyMissingDefaults(
				omitReservedPropNames(this.#deserialize(serializedProps)),
				definitions,
				receiveLocalDefault,
			);
			validateNormalizedProps(received, definitions);
			const nextProps = this.#commitCallbacks(received);
			this.#commitProps(nextProps, serializedProps);
			return nextProps as RemoteValue<P>;
		} catch (error) {
			const propsError = toValidationFailure(error);
			console.error("Error deserializing props:", propsError);
			this.options.event.emit(EVENT.ERROR, propsError);
			throw propsError;
		}
	}

	/**
	 * Points the stable callbacks at a validated snapshot's wrappers, and returns
	 * the snapshot with each top-level callback replaced by its stable function.
	 * Callbacks nested in objects and arrays keep their own wrappers.
	 */
	#commitCallbacks(received: Record<string, unknown>): Record<string, unknown> {
		const nextProps = { ...received };
		const callbacks = new Map<string, CallableFunction>();
		for (const [key, value] of Object.entries(nextProps)) {
			if (typeof value !== "function") continue;
			callbacks.set(key, value as CallableFunction);
			nextProps[key] = this.#stableCallback(key, value.name);
		}
		this.#committedCallbacks = callbacks;
		return nextProps;
	}

	/** Returns the prop's stable function, creating it on first use. */
	#stableCallback(key: string, name: string): CallableFunction {
		const existing = this.#stableCallbacks.get(key);
		if (existing) return existing;
		const callback = createForwardingWrapper(name, () =>
			this.#committedCallbacks.get(key),
		);
		this.#stableCallbacks.set(key, callback);
		return callback;
	}

	/** Replaces the live props object's fields with the next snapshot's. */
	#commitProps(
		nextProps: Record<string, unknown>,
		serializedProps: SerializedProps,
	): void {
		const props = this.props as Record<string, unknown>;
		for (const key of Object.keys(props)) {
			if (!Object.hasOwn(nextProps, key)) delete props[key];
		}
		Object.assign(props, nextProps);
		if (!this.#initialized) {
			this.#pendingBootstrapProps = serializedProps;
		}
	}

	/**
	 * Defers new subscriptions until the next update and skips cancelled observers.
	 * Observes async failures without awaiting subscribers or delaying acknowledgement.
	 */
	#notifyPropsHandlers(nextProps: RemoteValue<P>): void {
		for (const [handler, registration] of [...this.#propsHandlers]) {
			if (this.#propsHandlers.get(handler) !== registration) continue;
			try {
				void Promise.resolve(handler(nextProps)).catch((error: unknown) => {
					console.error("Error in props handler:", error);
				});
			} catch (error) {
				console.error("Error in props handler:", error);
			}
		}
	}

	destroy(): void {
		this.#propsHandlers.clear();
		this.#pendingBootstrapProps = null;
	}

	onProps(handler: (props: RemoteValue<P>) => void): () => void {
		const registration = this.#propsHandlers.get(handler) ?? {};
		this.#propsHandlers.set(handler, registration);

		return () => {
			if (this.#propsHandlers.get(handler) === registration)
				this.#propsHandlers.delete(handler);
		};
	}

	#deserialize(serializedProps: SerializedProps): Record<string, unknown> {
		return deserializeProps(
			this.#filterUndeliveredProps(serializedProps),
			this.options.getBridge(),
			this.options.getConsumerWindow(),
			this.options.getConsumerOrigin(),
			this.#expectedDefinitions(),
		);
	}

	/**
	 * Discards every field this host does not expect: undeclared fields,
	 * including those of `undefined` definition entries, and declared props
	 * that are not delivered to this host. A host without definitions keeps
	 * every field.
	 */
	#filterUndeliveredProps<T extends Record<string, unknown>>(props: T): T {
		if (this.propDefinitions === "unchecked") return props;
		return selectExpectedFields(props, this.#expectedDefinitions());
	}

	/**
	 * Selects the props this host expects: consumer-only props and props whose
	 * `deliverTo` excludes this host are never delivered, so they are neither
	 * required nor accepted.
	 */
	#expectedDefinitions(): Partial<PropsDefinition<P>> {
		// Both origins are fixed once the host starts, so the selection is too.
		this.#deliveredPropDefinitions ??= getDeliveredPropDefinitions(
			// An unchecked host requires and validates no prop.
			this.propDefinitions === "unchecked"
				? (EMPTY_PROP_DEFINITIONS as PropsDefinition<P>)
				: this.propDefinitions,
			createDeliveryTarget(this.#hostOrigin, this.options.getConsumerOrigin()),
		);
		return this.#deliveredPropDefinitions;
	}
}
