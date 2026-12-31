type CleanupTask = () => void | Promise<void>;

/**
 * Manages cleanup tasks for proper resource disposal in a LIFO (Last-In-First-Out) order.
 *
 * @internal
 */
export class CleanupManager {
	private tasks: CleanupTask[] = [];
	private cleaned = false;

	/**
	 * Registers a cleanup task to be executed when {@link cleanup} is called.
	 *
	 * @remarks
	 * If cleanup has already been performed, the task is scheduled on a microtask
	 * and executed asynchronously rather than being registered. This ensures
	 * late-registered tasks are still handled appropriately while safely capturing
	 * both sync and async task failures.
	 *
	 * @internal
	 */
	register(task: CleanupTask): void {
		if (this.cleaned) {
			void Promise.resolve()
				.then(() => task())
				.catch((err) => {
					console.error("Error in cleanup task:", err);
				});
			return;
		}
		this.tasks.push(task);
	}

	/**
	 * Executes all registered cleanup tasks in LIFO order.
	 *
	 * @remarks
	 * Each task is awaited individually, and errors are caught and logged
	 * to prevent one failing task from blocking subsequent cleanup operations.
	 * Calling this method multiple times has no effect after the first call.
	 *
	 * @internal
	 */
	async cleanup(): Promise<void> {
		const tasks = this.takeCleanupTasks();
		for (const task of tasks) {
			try {
				await task();
			} catch (err) {
				console.error("Error in cleanup task:", err);
			}
		}
	}

	/** Claims the pending LIFO batch before any user task runs. */
	private takeCleanupTasks(): CleanupTask[] {
		this.cleaned = true;
		const tasks = this.tasks.reverse();
		this.tasks = [];
		return tasks;
	}
}
