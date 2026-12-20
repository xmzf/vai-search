/** Time windows a search can be limited to; `undefined` means any time. */
export type TimeRange = "day" | "week" | "month" | "year";

/** What one engine is asked to find. */
export interface EngineQuery {
	query: string;
	/** BCP-47-ish language hint, e.g. `en`, `zh-CN`, or `auto`. */
	language: string;
	timeRange?: TimeRange;
	/** 1-based result page. */
	page: number;
	maxResults: number;
	safeSearch: 0 | 1 | 2;
}

export type ResultKind = "web" | "news" | "image" | "video" | "paper" | "code" | "reference" | "discussion";

/**
 * One search hit as an engine reports it, before scoring. Engines fill what
 * they know and leave the rest out, so the UI degrades gracefully.
 */
export interface RawResult {
	kind: ResultKind;
	title: string;
	url: string;
	/** Plain text; engines never hand over HTML here. */
	snippet: string;
	/** Engine that returned the hit, e.g. `duckduckgo` or `wikipedia`. */
	engine: string;
	/** ISO 8601 date when the engine knows it, else null. */
	publishedAt?: string | null;
	/** Site, publication or repository name when known. */
	source?: string | null;
	author?: string | null;
	/** Small preview image. */
	thumbnail?: string | null;
	/** Site icon as a data URL, when an engine embeds one in its page. */
	icon?: string | null;
	/** Images: the full-size file. Videos: the embeddable player URL. */
	media?: string | null;
	width?: number | null;
	height?: number | null;
	/** Video length in seconds. */
	duration?: number | null;
	/** Facts worth showing: stars, journal, version, license... */
	meta?: Record<string, string | number>;
}

export interface EngineError extends Error {
	/** One of our own reasons, so the UI can explain without the engine's words. */
	reason?: "timeout" | "blocked" | "unavailable" | "invalid";
	status?: number;
}

export function engineError(reason: NonNullable<EngineError["reason"]>, message: string, status?: number): EngineError {
	const error = new Error(message) as EngineError;
	error.name = "EngineError";
	error.reason = reason;
	error.status = status;
	return error;
}
