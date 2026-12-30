/**
 * @packageDocumentation
 * Recognizes a request that arrives a second time, so its handler runs once.
 */

import { setBounded } from "../utils/bounded-map";

/**
 * Answers kept per sender. Only answers posted just before the page was kept
 * can be lost, so few are ever needed.
 */
const MAX_ANSWERS = 50;

/**
 * Characters kept per sender, over all its answers before the newest. An answer
 * can hold a whole document or image, which must not stay in memory for the
 * session. The newest one stays whatever its size, because it is the likeliest
 * to be lost.
 */
const MAX_ANSWER_CHARACTERS = 5_000_000;

/** The messenger in the other window that sends the requests. */
interface Sender {
	id: string;
	/** Number of the newest request; messages arrive in the order they were sent. */
	latest: number;
	running: Set<string>;
	answers: Map<string, string>;
}

/**
 * What to do with a request: run it, wait for the run that already started,
 * repeat its answer, or report that the answer is gone.
 */
export type Admission = "new" | "running" | "forgotten" | { answer: string };

/** Splits a request ID into its sender and number; see {@link createRequestIds}. */
function parseRequestId(id: string): { sender: string; number: number } {
	const dot = id.lastIndexOf(".");
	return { sender: id.slice(0, dot), number: Number(id.slice(dot + 1)) };
}

/**
 * Makes request IDs that a {@link ReceivedRequests} can order: the sender,
 * then a number that counts up.
 * @internal
 */
export function createRequestIds(sender: string): () => string {
	let latest = 0;
	return () => `${sender}.${++latest}`;
}

/**
 * Requests received from each window, for the messenger that answers them.
 *
 * @remarks
 * A window sends its unanswered requests again after the back/forward cache
 * restores its page, because a browser can lose messages while it keeps one.
 * Numbers tell a repeated request from a new one without a list of all IDs.
 *
 * @internal
 */
export class ReceivedRequests {
	#senders = new WeakMap<Window, Sender>();

	/** Classifies a request and, when it is new, records that it runs. */
	admit(source: Window, requestId: string): Admission {
		const { sender: id, number } = parseRequestId(requestId);
		let sender = this.#senders.get(source);
		// A new document in the window counts its requests from the start.
		if (sender?.id !== id) {
			sender = { id, latest: 0, running: new Set(), answers: new Map() };
			this.#senders.set(source, sender);
		}
		if (number <= sender.latest) {
			if (sender.running.has(requestId)) return "running";
			const answer = sender.answers.get(requestId);
			return answer === undefined ? "forgotten" : { answer };
		}
		sender.latest = number;
		sender.running.add(requestId);
		return "new";
	}

	/** Keeps the answer to a request in case the other window asks again. */
	settle(source: Window, requestId: string, answer: string): void {
		const sender = this.#senders.get(source);
		if (!sender?.running.delete(requestId)) return;
		setBounded(sender.answers, requestId, answer, MAX_ANSWERS);
		dropOversizedHistory(sender.answers);
	}
}

/**
 * Drops the oldest answers while those before the newest are too large
 * together. The newest always stays, so its own size never costs the others.
 */
function dropOversizedHistory(answers: Map<string, string>): void {
	const older = [...answers].slice(0, -1);
	let characters = 0;
	for (const [, answer] of older) characters += answer.length;
	for (const [id, answer] of older) {
		if (characters <= MAX_ANSWER_CHARACTERS) return;
		answers.delete(id);
		characters -= answer.length;
	}
}
