// node --expose-gc --max-semi-space-size=256 wire-measure.mjs <build dir> <label> <latency|memory>: one JSON line.
import { openWorkloads } from "./wire-workloads.mjs";

const [dir, label, mode] = process.argv.slice(2);
const work = await openWorkloads(await import(`${dir}/${label}/lib.mjs`));

const out = {};
for (const [name, [op, samples]] of Object.entries(work)) {
	for (let i = 0; i < samples / 2; i++) op(); // warm up
	if (mode === "latency") {
		const s = [];
		for (let i = 0; i < samples; i++) {
			const t = process.hrtime.bigint();
			op();
			s.push(Number(process.hrtime.bigint() - t) / 1e6);
		}
		s.sort((a, b) => a - b);
		out[name] = { p50: s[samples >> 1], p95: s[Math.floor(samples * 0.95)] };
	} else {
		const s = [];
		for (let i = 0; i < 9; i++) {
			gc();
			const a = process.memoryUsage().heapUsed;
			op();
			s.push(process.memoryUsage().heapUsed - a);
		}
		s.sort((a, b) => a - b);
		out[name] = { bytes: s[4] };
	}
}
console.log(JSON.stringify(out));
