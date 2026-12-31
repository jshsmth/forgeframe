// node wire-properties.mjs <build dir> <baseline> <contender> <from> <to>: a quarter
// of the edge cases and the random seeds, one JSON line.
import { edgeCases, openRealm, randomCase } from "./wire-cases.mjs";
import { createChecker } from "./wire-checks.mjs";

const [dir, baseLabel, label, from, to] = process.argv.slice(2);
process.on("unhandledRejection", () => {});
await openRealm();
const { stats, failures, check, checkMessage } = createChecker(
	await import(`${dir}/${baseLabel}/lib.mjs`),
	await import(`${dir}/${label}/lib.mjs`),
	{ firstOnly: Boolean(process.env.FIRST) },
);
const report = () => {
	const shown = failures.slice(0, process.env.VERBOSE ? 60 : 12);
	console.log(JSON.stringify({ stats, failures: shown }));
	process.exit();
};
const seeds = Number(to) - Number(from);
const quarter = Math.round(Number(from) / seeds) % 4;
let index = 0;
try {
	for (const c of edgeCases())
		if (index++ % 4 === quarter) await check(c, "edge");
	for (let seed = Number(from); seed < Number(to); seed++) {
		await check(randomCase(seed), "random");
		checkMessage(seed, "random");
	}
} catch (error) {
	if (failures.length === 0) throw error;
}
report();
