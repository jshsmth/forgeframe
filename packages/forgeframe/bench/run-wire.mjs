/**
 * Proves a rewrite of the wire codec against a baseline.
 *
 *   node packages/forgeframe/bench/run-wire.mjs base=git:main new=packages/forgeframe
 */
import { compare } from "./compare.mjs";

await compare({
	exports: {
		index: "{ prop }",
		errors: "{ ForgeFrameError }",
		"communication/value-codec":
			"{ createFunctionRef, decodeArguments, decodeFromWire, encodeArguments, encodeForWire }",
		"communication/protocol": "{ deserializeMessage, serializeMessage }",
		"communication/bridge": "{ FunctionBridge, serializeFunctions }",
		"props/normalize": "{ getPropsForHost }",
		"utils/wire-value": "{ assertAdmissible }",
	},
	properties: "wire-properties.mjs",
	workloads: "wire-workloads.mjs",
	seeds: 40_000,
	compared:
		"check, encode, stringify, decode, calls, results, batches; text, errors, user code, registrations",
	invariant: "round trip",
});
