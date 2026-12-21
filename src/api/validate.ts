/** Request validation for the search API. Everything the client sends is untrusted. */
import { MAX_CONTEXT_CHARS } from "../ai/prompt.ts";
import { isCalendarDate } from "../search/constraints.ts";
import { SOURCE_IDS, isSourceId, isWindowId, type SourceId, type WindowId } from "../search/sources.ts";
import { isVerticalId } from "../pipeline.ts";
import { MAX_PAGE } from "./search-protocol.ts";

export { MAX_PAGE } from "./search-protocol.ts";

export const MAX_QUERY_LENGTH = 300;
export const MAX_HISTORY_TURNS = 40;
export const MAX_HISTORY_ANSWER_CHARS = 20_000;

export interface SearchRequest {
	q: string;
	vertical?: string;
	w?: WindowId;
	s?: SourceId[];
	/** Decision model id; `auto` or absent uses the configured chain. */
	m?: string;
	page?: number;
	safe?: 0 | 1 | 2;
	from?: string;
	to?: string;
	/** Interface language chosen by the user; AI answers are written in this language. */
	lang?: string;
	/** Earlier AI turns for a follow-up question. */
	history?: { q: string; a: string }[];
}

export class ValidationError extends Error {}

export function validateSearchRequest(input: unknown): SearchRequest {
	if (typeof input !== "object" || input === null) throw new ValidationError("Invalid input");
	const { q, v, w, s, m, page: namedPage, p, safe, from, to, lang, history } = input as Record<string, unknown>;
	const page = namedPage === undefined ? p : namedPage;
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
	if (from !== undefined) {
		if (!isCalendarDate(from)) throw new ValidationError("from must be a date in YYYY-MM-DD format");
		out.from = from;
	}
	if (to !== undefined) {
		if (!isCalendarDate(to)) throw new ValidationError("to must be a date in YYYY-MM-DD format");
		out.to = to;
	}
	if (out.from && out.to && out.from > out.to) throw new ValidationError("from must be on or before to");
	if (typeof lang === "string" && /^[a-zA-Z]{2,3}(-[a-zA-Z]{2,4})?$/.test(lang)) out.lang = lang;
	if (history !== undefined) {
		if (!Array.isArray(history)) throw new ValidationError("history must be an array of {q, a} turns");
		if (history.length > MAX_HISTORY_TURNS) throw new ValidationError(`history must contain at most ${MAX_HISTORY_TURNS} turns`);
		// Keep the newest valid turns that fit in the context budget, oldest first.
		const turns: { q: string; a: string }[] = [];
		let used = 0;
		for (let index = history.length - 1; index >= 0; index -= 1) {
			const entry = history[index];
			if (typeof entry !== "object" || entry === null) continue;
			const { q: question, a: answer } = entry as Record<string, unknown>;
			if (typeof question !== "string" || typeof answer !== "string") continue;
			const turnQ = question.trim();
			const turnA = answer.trim();
			if (turnQ === "" || turnQ.length > MAX_QUERY_LENGTH || turnA === "" || turnA.length > MAX_HISTORY_ANSWER_CHARS) continue;
			const cost = turnQ.length + turnA.length;
			if (used + cost > MAX_CONTEXT_CHARS) break;
			used += cost;
			turns.push({ q: turnQ, a: turnA });
		}
		turns.reverse();
		if (turns.length > 0) out.history = turns;
	}
	return out;
}
