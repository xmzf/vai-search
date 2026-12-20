/** Request validation for the search API. Everything the client sends is untrusted. */
import { SOURCE_IDS, isSourceId, isWindowId, type SourceId, type WindowId } from "../search/sources.ts";
import { isVerticalId } from "../pipeline.ts";

export const MAX_QUERY_LENGTH = 300;
export const MAX_PAGE = 5;

export interface SearchRequest {
	q: string;
	vertical?: string;
	w?: WindowId;
	s?: SourceId[];
	/** Decision model id; `auto` or absent uses the configured chain. */
	m?: string;
	page?: number;
	safe?: 0 | 1 | 2;
	/** Query language tag; absent lets the server detect it. */
	lang?: string;
}

export class ValidationError extends Error {}

export function validateSearchRequest(input: unknown): SearchRequest {
	if (typeof input !== "object" || input === null) throw new ValidationError("Invalid input");
	const { q, v, w, s, m, page, safe, lang } = input as Record<string, unknown>;
	if (typeof q !== "string" || q.trim().length === 0 || q.length > MAX_QUERY_LENGTH) {
		throw new ValidationError(`q must be a non-empty string up to ${MAX_QUERY_LENGTH} characters`);
	}
	const out: SearchRequest = { q: q.trim() };
	if (m !== undefined) {
		if (typeof m !== "string" || m.length === 0 || m.length > 200) throw new ValidationError("m must be a model id");
		out.m = m;
	}
	if (typeof v === "string" && v && !isVerticalId(v) && v !== "ai") {
		throw new ValidationError(`v must be one of: all, ai, web, news, images, videos, scholar, code`);
	}
	if (typeof v === "string" && v) out.vertical = v;
	if (typeof w === "string" && w) {
		if (!isWindowId(w)) throw new ValidationError("w must be one of: any, day, week, month, year");
		out.w = w;
	}
	if (s !== undefined) {
		if (!Array.isArray(s)) throw new ValidationError("s must be an array of source ids");
		// Bound the raw list before filtering so duplicates and invalid entries count too.
		if (s.length > SOURCE_IDS.length) throw new ValidationError(`s must contain at most ${SOURCE_IDS.length} entries`);
		const ids = [...new Set(s.filter((v): v is SourceId => typeof v === "string" && isSourceId(v)))];
		if (ids.length > 0) out.s = ids;
	}
	if (page !== undefined) {
		if (typeof page !== "number" || !Number.isInteger(page) || page < 1 || page > MAX_PAGE) {
			throw new ValidationError(`page must be an integer from 1 to ${MAX_PAGE}`);
		}
		out.page = page;
	}
	if (safe !== undefined) {
		if (safe !== 0 && safe !== 1 && safe !== 2) throw new ValidationError("safe must be 0, 1 or 2");
		out.safe = safe;
	}
	if (typeof lang === "string" && /^[a-zA-Z]{2,3}(-[a-zA-Z]{2,4})?$/.test(lang)) out.lang = lang;
	return out;
}
