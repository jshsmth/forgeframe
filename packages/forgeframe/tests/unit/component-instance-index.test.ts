/**
 * Unit tests for the internal component instance index in `@/core/component-instance-index`.
 *
 * Covers per-tag lookups, removal by UID, and clearing.
 */
import { afterEach, describe, expect, it } from "vitest";
import {
	clearIndexedInstances,
	getComponentInstancesByTag,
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

		expect(getComponentInstancesByTag("payments-widget")).toEqual([
			alpha,
			beta,
		]);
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

		expect(getComponentInstancesByTag("shared-tag")).toEqual([second]);
		expect(getIndexedComponentInstances()).toEqual([
			{ tag: "shared-tag", instance: second },
		]);
	});

	it("should return an empty array for unknown tags and ignore missing uids", () => {
		removeIndexedComponentInstance("missing-uid");

		expect(getComponentInstancesByTag("missing-tag")).toEqual([]);
		expect(getIndexedComponentInstances()).toEqual([]);
	});

	it("should clear all indexed instances across tags", () => {
		indexComponentInstance("tag-a", createInstance("alpha"));
		indexComponentInstance("tag-b", createInstance("beta"));

		clearIndexedInstances();

		expect(getComponentInstancesByTag("tag-a")).toEqual([]);
		expect(getComponentInstancesByTag("tag-b")).toEqual([]);
		expect(getIndexedComponentInstances()).toEqual([]);
	});
});
