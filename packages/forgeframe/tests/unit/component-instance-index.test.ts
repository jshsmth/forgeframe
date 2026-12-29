/**
 * Unit tests for the internal component instance index in `@/core/component-instance-index`.
 *
 * Covers tagged entries, removal by UID, and clearing.
 */
import { afterEach, describe, expect, it } from "vitest";
import {
	clearIndexedInstances,
	getIndexedComponentInstances,
	type IndexedComponentInstance,
	indexComponentInstance,
	removeIndexedComponentInstance,
} from "@/core/component-instance-index";

function createInstance(uid: string): IndexedComponentInstance {
	return { uid } as IndexedComponentInstance;
}

afterEach(() => {
	clearIndexedInstances();
});

describe("component-instance-index", () => {
	it("should index instances by tag and expose the global snapshot", () => {
		const alpha = createInstance("alpha");
		const beta = createInstance("beta");

		indexComponentInstance("payments-widget", alpha);
		indexComponentInstance("payments-widget", beta);

		expect(getIndexedComponentInstances()).toEqual([
			{ tag: "payments-widget", instance: alpha },
			{ tag: "payments-widget", instance: beta },
		]);
	});

	it("should remove a single uid without disturbing sibling instances for the same tag", () => {
		const first = createInstance("first");
		const second = createInstance("second");

		indexComponentInstance("shared-tag", first);
		indexComponentInstance("shared-tag", second);
		removeIndexedComponentInstance("first");

		expect(getIndexedComponentInstances()).toEqual([
			{ tag: "shared-tag", instance: second },
		]);
	});

	it("should ignore missing uids", () => {
		removeIndexedComponentInstance("missing-uid");

		expect(getIndexedComponentInstances()).toEqual([]);
	});

	it("should clear all indexed instances across tags", () => {
		indexComponentInstance("tag-a", createInstance("alpha"));
		indexComponentInstance("tag-b", createInstance("beta"));

		clearIndexedInstances();

		expect(getIndexedComponentInstances()).toEqual([]);
	});
});
