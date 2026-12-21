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

/** The request was refused before any result; `status` is the HTTP status. */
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
 * when the stream ends; rejects with `SearchFailure` when the request itself
 * is turned away, or with a network error when the service cannot be reached.
 */
export async function streamSearch(body: SearchBody, onEvent: (event: SearchEvent) => void, signal: AbortSignal): Promise<void> {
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

async function errorDetails(response: Response): Promise<{ message?: unknown; error?: unknown; siteKey?: unknown }> {
	return (await response.json().catch(() => null) as { message?: unknown; error?: unknown; siteKey?: unknown } | null) ?? {};
}
