/** ForgeFrameError, its code union and the renamed public types. */
import {
	ForgeFrameError,
	type ForgeFrameErrorCode,
	type Host,
	type OriginMatcher,
	type RemoteErrorCause,
} from "@/index";
import type { IsEqual } from "./assert";

declare const caught: unknown;

// The code union is exactly the documented codes, and ForgeFrameError.code uses it.
export const codeUnion: IsEqual<
	ForgeFrameErrorCode,
	| "POPUP_BLOCKED"
	| "INIT_TIMEOUT"
	| "VALIDATION"
	| "VERSION_MISMATCH"
	| "ORIGIN_REJECTED"
	| "CANCELLED"
	| "CLOSED"
	| "CAPACITY"
> = true;
export const errorCode: IsEqual<ForgeFrameError["code"], ForgeFrameErrorCode> =
	true;

if (caught instanceof ForgeFrameError) {
	// @ts-expect-error code is read-only
	caught.code = "CLOSED";
}

const applicationError = new ForgeFrameError("VALIDATION", "Bad input", {
	cause: new Error("schema"),
});
void applicationError;
// @ts-expect-error codes are a fixed set
new ForgeFrameError("TIMEOUT", "Not a code");

const matcher: OriginMatcher = ["https://a.example", /^https:\/\/b\./];
void matcher;
// @ts-expect-error DomainMatcher was renamed OriginMatcher
type RemovedDomainMatcher = import("@/index").DomainMatcher;
// @ts-expect-error PopupOpenError was replaced by ForgeFrameError with POPUP_BLOCKED
type RemovedPopupOpenError = import("@/index").PopupOpenError;
export type RemovedErrorTypes = [RemovedDomainMatcher, RemovedPopupOpenError];

declare const host: Host<{ amount: number }>;
const consumerOrigin: string = host.consumerOrigin;
void consumerOrigin;
// @ts-expect-error consumerOrigin is read-only
host.consumerOrigin = "https://other.example";
// @ts-expect-error getConsumerDomain() was replaced by consumerOrigin
host.getConsumerDomain();

export const remoteCause: IsEqual<
	RemoteErrorCause,
	{ name?: string; code?: string | number }
> = true;
