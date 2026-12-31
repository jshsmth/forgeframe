/**
 * Proves a rewrite of the props validation against a baseline.
 *
 *   node packages/forgeframe/bench/run.mjs base=git:main new=packages/forgeframe
 */
import { compare } from "./compare.mjs";

await compare({
	exports: {
		index: "{ prop }",
		"props/normalize":
			"{ normalizeProps, normalizeValue, revalidatePropInputs, validateNormalizedProps, validateUnchanged }",
		"core/consumer/props-pipeline": "{ ConsumerPropsPipeline }",
	},
	properties: "properties.mjs",
	workloads: "workloads.mjs",
	seeds: 40_000,
	compared:
		"validate, normalize, unchanged, recheck; output, identity, errors, side effects",
	invariant: "idempotence",
});
