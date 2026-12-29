/**
 * Unit tests for utility modules (`uid`, `cleanup`, and `promise`).
 *
 * Covers UID generation, cleanup task ordering, deferred promises, and timeout behavior.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CleanupManager } from "@/utils/cleanup";
import { createDeferred, promiseTimeout } from "@/utils/promise";
import { generateShortUID, generateUID } from "@/utils/uid";

describe("UID Utils", () => {
	it("should generate unique UIDs", () => {
		const uid1 = generateUID();
		const uid2 = generateUID();

		expect(uid1).not.toBe(uid2);
		expect(uid1).toMatch(/^[a-z0-9]+_[a-z0-9]+$/);
	});

	it("should generate short UIDs", () => {
		const uid = generateShortUID();
		expect(uid.length).toBeGreaterThan(0);
		expect(uid.length).toBeLessThan(15);
	});
});

describe("CleanupManager", () => {
	it("should handle async cleanup tasks", async () => {
		const manager = new CleanupManager();
		const results: string[] = [];
		const deferred = createDeferred<void>();

		manager.register(async () => {
			await deferred.promise;
			results.push("async");
		});
		manager.register(() => {
			results.push("sync");
		});

		const cleanup = manager.cleanup();
		expect(results).toEqual(["sync"]);
		deferred.resolve();
		await cleanup;

		expect(results).toEqual(["sync", "async"]);
	});

	it("runs every task in LIFO order when earlier ones throw or reject", async () => {
		const manager = new CleanupManager();
		const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
		const order: string[] = [];
		const thrown = new Error("sync cleanup failure");
		const rejected = new Error("async cleanup failure");

		manager.register(() => {
			order.push("first");
		});
		manager.register(async () => {
			order.push("rejects");
			throw rejected;
		});
		manager.register(() => {
			order.push("throws");
			throw thrown;
		});
		manager.register(() => {
			order.push("last");
		});

		await expect(manager.cleanup()).resolves.toBeUndefined();

		expect(order).toEqual(["last", "throws", "rejects", "first"]);
		expect(consoleSpy.mock.calls).toEqual([
			["Error in cleanup task:", thrown],
			["Error in cleanup task:", rejected],
		]);
	});

	it("should only cleanup once", async () => {
		const manager = new CleanupManager();
		let count = 0;

		manager.register(() => {
			count++;
		});

		await manager.cleanup();
		await manager.cleanup();

		expect(count).toBe(1);
	});

	it("should catch async errors for tasks registered after cleanup", async () => {
		const manager = new CleanupManager();
		const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

		await manager.cleanup();
		manager.register(async () => {
			throw new Error("late async cleanup failure");
		});

		await vi.waitFor(() =>
			expect(consoleSpy).toHaveBeenCalledExactlyOnceWith(
				"Error in cleanup task:",
				expect.objectContaining({ message: "late async cleanup failure" }),
			),
		);
	});
});

describe("Promise Utils", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("promiseTimeout should preserve the result and clear its timer on success", async () => {
		const deferred = createDeferred<string>();
		const result = promiseTimeout(
			deferred.promise,
			100,
			() => new Error("late"),
		);

		deferred.resolve("success");

		await expect(result).resolves.toBe("success");
		expect(vi.getTimerCount()).toBe(0);
	});

	it("promiseTimeout should preserve the error and clear its timer on failure", async () => {
		const deferred = createDeferred<string>();
		const result = promiseTimeout(
			deferred.promise,
			100,
			() => new Error("late"),
		);
		const error = new Error("operation failed");

		deferred.reject(error);

		await expect(result).rejects.toBe(error);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("promiseTimeout should reject at the deadline and allow the operation to settle later", async () => {
		const deferred = createDeferred<string>();
		const result = promiseTimeout(
			deferred.promise,
			10,
			() => new Error("Host did not initialize (10ms)"),
		);
		const assertion = expect(result).rejects.toThrow(
			"Host did not initialize (10ms)",
		);

		await vi.advanceTimersByTimeAsync(10);
		await assertion;
		expect(vi.getTimerCount()).toBe(0);
	});

	describe("promiseTimeout when its timer fires late, as after a suspended page", () => {
		const startedAt = new Date("2026-01-01T00:00:00Z").getTime();

		/** Runs the timer, set for `ms`, `lateBy` after its time. */
		async function fireLate(ms: number, lateBy: number) {
			vi.setSystemTime(startedAt);
			const deferred = createDeferred<string>();
			const outcome = vi.fn();
			void promiseTimeout(deferred.promise, ms, () => new Error("late")).then(
				outcome,
				(error: Error) => outcome(error.message),
			);
			vi.setSystemTime(startedAt + lateBy);
			await vi.advanceTimersByTimeAsync(ms);
			return { deferred, outcome };
		}

		it("lets the operation finish within one extension of at most 5 seconds", async () => {
			const { deferred, outcome } = await fireLate(10_000, 60_000);
			await vi.advanceTimersByTimeAsync(4999);
			expect(outcome).not.toHaveBeenCalled();

			deferred.resolve("success");
			await vi.advanceTimersByTimeAsync(0);
			expect(outcome).toHaveBeenCalledExactlyOnceWith("success");
			expect(vi.getTimerCount()).toBe(0);
		});

		it("rejects at the end of the extension, even when that is late too", async () => {
			const { outcome } = await fireLate(10_000, 60_000);
			vi.setSystemTime(startedAt + 600_000);
			await vi.advanceTimersByTimeAsync(5000);
			expect(outcome).toHaveBeenCalledExactlyOnceWith("late");
			expect(vi.getTimerCount()).toBe(0);
		});

		it("extends a shorter timeout by its own length only", async () => {
			const { outcome } = await fireLate(300, 60_000);
			await vi.advanceTimersByTimeAsync(299);
			expect(outcome).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(1);
			expect(outcome).toHaveBeenCalledExactlyOnceWith("late");
		});

		it("does not extend for the delay of a busy page or a background tab", async () => {
			const { outcome } = await fireLate(10_000, 1000);
			expect(outcome).toHaveBeenCalledExactlyOnceWith("late");
		});
	});

	it("promiseTimeout should not run before its trigger starts it", async () => {
		let start = () => {};
		const result = promiseTimeout(
			new Promise<never>(() => {}),
			10,
			() => new Error("late"),
			(begin) => {
				start = begin;
				return () => undefined;
			},
		);
		const assertion = expect(result).rejects.toThrow("late");
		expect(vi.getTimerCount()).toBe(0);

		start();
		await vi.advanceTimersByTimeAsync(10);
		await assertion;
	});

	it("promiseTimeout should stop its trigger when the operation settles first", async () => {
		const stop = vi.fn();
		await promiseTimeout(
			Promise.resolve("success"),
			10,
			() => new Error("late"),
			() => stop,
		);
		expect(stop).toHaveBeenCalledOnce();
	});
});
