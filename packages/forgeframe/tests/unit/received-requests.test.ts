/** Unit tests for `@/communication/received-requests`: each request runs once. */
import { describe, expect, it } from "vitest";
import {
	createRequestIds,
	ReceivedRequests,
} from "@/communication/received-requests";
import { createFrameWindow } from "../frame-window";

describe("ReceivedRequests", () => {
	const setup = () => ({
		received: new ReceivedRequests(),
		source: createFrameWindow(),
		nextId: createRequestIds("sender"),
	});

	it("admits a request once, and repeats its answer after it settled", () => {
		const { received, source, nextId } = setup();
		const [first, second] = [nextId(), nextId()];

		expect(received.admit(source, first)).toBe("new");
		expect(received.admit(source, second)).toBe("new");
		expect(received.admit(source, first)).toBe("running");
		received.settle(source, first, "the answer");

		expect(received.admit(source, first)).toEqual({ answer: "the answer" });
		expect(received.admit(source, second)).toBe("running");
	});

	it("still knows a document's requests after another document used the window", () => {
		const { received, source, nextId } = setup();
		const [settled, open, unseen] = [nextId(), nextId(), nextId()];
		received.admit(source, settled);
		received.settle(source, settled, "the answer");
		received.admit(source, open);

		const nextIdOfOther = createRequestIds("other");
		expect(received.admit(source, nextIdOfOther())).toBe("new");
		expect(received.admit(source, open)).toBe("running");
		received.settle(source, open, "a late answer");

		expect(received.admit(source, settled)).toEqual({ answer: "the answer" });
		expect(received.admit(source, open)).toEqual({ answer: "a late answer" });
		expect(received.admit(source, unseen)).toBe("new");
	});

	it("knows a document after far more others than a session history holds", () => {
		const { received, source, nextId } = setup();
		const open = nextId();
		received.admit(source, open);
		for (let page = 0; page < 500; page += 1)
			received.admit(source, createRequestIds(`page ${page}`)());

		expect(received.admit(source, open)).toBe("running");
	});

	it("reports an answer it no longer has, instead of running the request again", () => {
		const { received, source, nextId } = setup();
		const ids = Array.from({ length: 51 }, nextId);
		for (const id of ids) {
			received.admit(source, id);
			received.settle(source, id, id);
		}

		expect(received.admit(source, ids[0] as string)).toBe("forgotten");
		expect(received.admit(source, ids[1] as string)).toEqual({
			answer: ids[1],
		});
	});

	it("drops the oldest answers once those before the newest are large together", () => {
		const { received, source, nextId } = setup();
		const answer = "x".repeat(2_000_000);
		const ids = Array.from({ length: 4 }, nextId);
		for (const id of ids) {
			received.admit(source, id);
			received.settle(source, id, answer);
		}
		expect(ids.map((id) => received.admit(source, id))).toEqual([
			"forgotten",
			{ answer },
			{ answer },
			{ answer },
		]);

		// Dropping small answers could not make room for one this large.
		const large = nextId();
		received.admit(source, large);
		received.settle(source, large, answer.repeat(4));
		expect(received.admit(source, ids[2] as string)).toEqual({ answer });
		expect(received.admit(source, ids[3] as string)).toEqual({ answer });
		expect(received.admit(source, large)).toEqual({ answer: answer.repeat(4) });
	});

	it("starts over for a new document in the same window", () => {
		const { received, source, nextId } = setup();
		const old = nextId();
		received.admit(source, old);
		const reloaded = createRequestIds("reloaded");

		expect(received.admit(source, reloaded())).toBe("new");
		expect(received.admit(source, reloaded())).toBe("new");
	});

	it("keeps windows apart, so none can read an answer meant for another", () => {
		const { received, source, nextId } = setup();
		const id = nextId();
		received.admit(source, id);
		received.settle(source, id, "private");

		expect(received.admit(createFrameWindow(), id)).toBe("new");
	});

	it("runs a request whose ID has no number", () => {
		const { received, source } = setup();
		expect(received.admit(source, "unnumbered")).toBe("new");
		expect(received.admit(source, "unnumbered")).toBe("new");
	});
});
