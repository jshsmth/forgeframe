import { availableParallelism } from "node:os";
import process from "node:process";
import { isMainThread, parentPort, Worker } from "node:worker_threads";

/**
 * Runs `jobs` on every processor. Each job is handed to the function that the
 * same file gives to `serve` in its workers.
 */
export function runAll(file, jobs, onResult = () => {}) {
	const results = [];
	let next = 0;
	const work = () =>
		new Promise((resolve, reject) => {
			const worker = new Worker(file);
			let current;
			const give = () => {
				if (next === jobs.length) {
					void worker.terminate().then(() => resolve());
					return;
				}
				current = next++;
				worker.postMessage(jobs[current]);
			};
			worker.on("message", (result) => {
				results[current] = result;
				onResult(result, jobs[current]);
				give();
			});
			worker.on("error", reject);
			give();
		});
	const count = Math.min(
		jobs.length,
		Number(process.env.WORKERS) || availableParallelism(),
	);
	return Promise.all(Array.from({ length: count }, work)).then(() => results);
}

export function serve(handle) {
	if (isMainThread) return;
	parentPort.on("message", async (job) => {
		parentPort.postMessage(await handle(job));
	});
}
