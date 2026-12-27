/** The search API as the page calls it: one request answered with a stream of events. */
import type { SearchEvent } from "../../src/pipeline.ts";
import { VERIFICATION_REQUIRED } from "../../src/api/search-protocol.ts";
import { requestVerification } from "./verification.ts";
import type { SearchParams } from "../router.ts";

export interface SearchBody {
	q: string;
	v?: string;
	w?: string;
	s?: string[];
	page?: number;
	safe?: 0 | 1 | 2;
	from?: string;
	to?: string;
	/** Interface language: the AI writes its answer in this language. */
	lang?: string;
	/** Earlier turns of an AI conversation, oldest first. */
	history?: { q: string; a: string }[];
}

export function searchBody(params: SearchParams, lang: string): SearchBody {
	return {
		q: params.q,
		v: params.vertical,
		w: params.window,
		s: params.sources,
		page: params.page,
		safe: params.safe,
		from: params.from,
		to: params.to,
		lang,
	};
}

/** A request or stream failure. In-band failures use a synthetic 5xx status. */
export class SearchFailure extends Error {
	readonly status: number;
	readonly code?: unknown;

	constructor(status: number, message: string, code?: unknown) {
		super(message);
		this.status = status;
		this.code = code;
	}
}

/**
 * POSTs the search and hands every event to `onEvent` as it arrives. Resolves
 * when the stream ends after a completion event. An overview may follow
 * completion, so keep reading until the response really closes.
 */
export async function streamSearch(body: SearchBody, onEvent: (event: SearchEvent) => void, signal: AbortSignal): Promise<void> {
	signal.throwIfAborted();
	const options = {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
		signal,
	};
	let response = await fetch("/api/search", options);
	if (response.status === 403) {
		const details = await errorDetails(response);
		if (details.error === VERIFICATION_REQUIRED && typeof details.siteKey === "string" && details.siteKey !== "") {
			if (await requestVerification(details.siteKey, signal)) response = await fetch("/api/search", options);
			else throw new SearchFailure(403, "", VERIFICATION_REQUIRED);
		} else {
			throw new SearchFailure(response.status, String(details.message ?? ""), details.error);
		}
	}
	if (!response.ok || !response.body) {
		const details = await errorDetails(response);
		throw new SearchFailure(response.status, String(details.message ?? ""), details.error);
	}

	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	let completed = false;
	let partial = false;
	function consume(line: string): void {
		if (!line.trim()) return;
		let event: SearchEvent | { type: "error" } | null;
		try {
			event = JSON.parse(line);
		} catch {
			// A damaged line costs one row, not the search.
			return;
		}
		if (!event || typeof event.type !== "string") return;
		if (event.type === "error") throw new SearchFailure(500, "");
		if (event.type === "done") completed = true;
		if (event.type === "ai_partial") partial = true;
		if (event.type === "ai") partial = false;
		onEvent(event);
		signal.throwIfAborted();
	}

	const cancel = () => { void reader.cancel().catch(() => {}); };
	signal.addEventListener("abort", cancel, { once: true });
	try {
		signal.throwIfAborted();
		for (;;) {
			const { value, done } = await reader.read();
			signal.throwIfAborted();
			const chunk = decoder.decode(value, { stream: !done });
			// Scan only the new chunk, even when a long row spans many reads.
			let start = 0;
			for (let end = chunk.indexOf("\n"); end !== -1; end = chunk.indexOf("\n", start)) {
				consume(buffer + chunk.slice(start, end));
				buffer = "";
				start = end + 1;
			}
			buffer += chunk.slice(start);
			if (done) {
				consume(buffer);
				break;
			}
		}
		if (!completed || partial) throw new SearchFailure(502, "");
	} catch (error) {
		cancel();
		throw error;
	} finally {
		signal.removeEventListener("abort", cancel);
		reader.releaseLock();
	}
}

async function errorDetails(response: Response): Promise<{ message?: unknown; error?: unknown; siteKey?: unknown }> {
	return (await response.json().catch(() => null) as { message?: unknown; error?: unknown; siteKey?: unknown } | null) ?? {};
}
