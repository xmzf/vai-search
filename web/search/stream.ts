/** The search API as the page calls it: one request answered with a stream of events. */
import type { SearchEvent } from "../../src/pipeline.ts";

export interface SearchBody {
	q: string;
	v?: string;
	w?: string;
	s?: string[];
	p?: number;
	/** Interface language: the AI writes its answer in this language. */
	lang?: string;
	/** Earlier turns of an AI conversation, oldest first. */
	history?: { q: string; a: string }[];
}

/** The request was refused before any result; `status` is the HTTP status. */
export class SearchFailure extends Error {
	readonly status: number;

	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

/**
 * POSTs the search and hands every event to `onEvent` as it arrives. Resolves
 * when the stream ends; rejects with `SearchFailure` when the request itself
 * is turned away, or with a network error when the service cannot be reached.
 */
export async function streamSearch(body: SearchBody, onEvent: (event: SearchEvent) => void, signal: AbortSignal): Promise<void> {
	const response = await fetch("/api/search", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
		signal,
	});
	if (!response.ok || !response.body) {
		let message = "";
		try {
			message = String(((await response.json()) as { message?: unknown }).message ?? "");
		} catch {
			// No explanation came along; the status says enough.
		}
		throw new SearchFailure(response.status, message);
	}

	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	for (;;) {
		const { value, done } = await reader.read();
		if (done) break;
		buffer += decoder.decode(value, { stream: true });
		let newline = buffer.indexOf("\n");
		while (newline !== -1) {
			const line = buffer.slice(0, newline).trim();
			buffer = buffer.slice(newline + 1);
			newline = buffer.indexOf("\n");
			if (line.length === 0) continue;
			try {
				onEvent(JSON.parse(line) as SearchEvent);
			} catch {
				// A damaged line costs one row, not the search.
			}
		}
	}
}
