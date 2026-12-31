import * as protocol from "@/communication/protocol";
import * as codec from "@/communication/value-codec";
import { ForgeFrameError } from "@/errors";
import { prop } from "@/props/prop";
import { assertAdmissible } from "@/utils/wire-value";
import * as plainCodec from "./reference-wire-codec";

/** The codec in `src`, and the plain walk that it must match. */
const shared = {
	ForgeFrameError,
	prop,
	createFunctionRef: codec.createFunctionRef,
	serializeMessage: protocol.serializeMessage,
	deserializeMessage: protocol.deserializeMessage,
};
export const current = { ...shared, ...codec, assertAdmissible };
export const reference = { ...shared, ...plainCodec };
