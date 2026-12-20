/**
 * AI answers: when one is worth writing, how it is generated, and how the same
 * question is answered again for anyone else without a second model call.
 *
 * The cache is keyed by answer mode, language, time window, prompt version and
 * the normalised question. A hit is returned as-is; a miss is generated once
 * from the grounding rows and stored for the lifetime of its window.
 */
import {
	AI_ANSWER_VERSION,
	AI_PROMPT_VERSION,
	buildAnswer,
	normaliseDraft,
	parseJsonObject,
	pickSources,
	type AiAnswer,
	type AiMode,
} from "./answer.ts";
import { generateSummary, summaryConfig, type SummaryConfig } from "./generate.ts";
import { hashKey, type LaneCache } from "../search/cache.ts";
import type { RankedItem } from "../search/rank.ts";
import type { WindowId } from "../search/sources.ts";
import { hostOf, truncate } from "../search/text.ts";

export interface AiRequest {
	query: string;
	language: string;
	window: WindowId;
	items: readonly RankedItem[];
}

export interface AiOutcome {
	answer?: AiAnswer;
	/** `insufficient`: too few distinct sources to ground an answer; `failed`: the model did not produce one. */
	reason?: "insufficient" | "failed";
}

export interface AiService {
	overview(request: AiRequest, signal?: AbortSignal): Promise<AiOutcome>;
	full(request: AiRequest, signal?: AbortSignal): Promise<AiOutcome>;
}

const MAX_SOURCES = 8;

/** How long an answer stays fresh; time-sensitive windows expire sooner. */
const TTL_SECONDS: Record<WindowId, number> = {
	any: 7 * 24 * 3600,
	day: 6 * 3600,
	week: 24 * 3600,
	month: 3 * 24 * 3600,
	year: 7 * 24 * 3600,
};

function cacheKey(mode: AiMode, request: AiRequest): string {
	const query = request.query.trim().replace(/\s+/g, " ").toLowerCase();
	return `ai|${AI_ANSWER_VERSION}|${AI_PROMPT_VERSION}|${request.language}|${request.window}|${mode}|${hashKey(query)}`;
}

export function aiService(config: SummaryConfig, cache: LaneCache): AiService {
	return {
		overview: (request, signal) => answerFor(config, cache, "overview", request, signal),
		full: (request, signal) => answerFor(config, cache, "full", request, signal),
	};
}

export function createAiService(env: unknown, cache: LaneCache): AiService | undefined {
	const config = summaryConfig(env);
	return config ? aiService(config, cache) : undefined;
}

async function answerFor(
	config: SummaryConfig,
	cache: LaneCache,
	mode: AiMode,
	request: AiRequest,
	signal?: AbortSignal,
): Promise<AiOutcome> {
	const picked = pickSources(request.items, MAX_SOURCES);
	const hosts = new Set(picked.map((item) => hostOf(item.url).toLowerCase())).size;
	// An overview is shown only when several sites back it; a full answer needs at least one.
	if (picked.length === 0 || (mode === "overview" ? picked.length < 3 || hosts < 3 : hosts < 1)) {
		return { reason: "insufficient" };
	}

	const key = cacheKey(mode, request);
	const stored = await cache.get(key);
	if (stored) {
		try {
			const answer = JSON.parse(stored) as AiAnswer;
			if (answer && answer.version === AI_ANSWER_VERSION && answer.mode === mode) {
				return { answer: { ...answer, cached: true } };
			}
		} catch {
			// A corrupt entry is a miss.
		}
	}

	try {
		const sources = picked.map((item, index) => ({
			n: index + 1,
			title: item.title,
			url: item.url,
			site: item.publisher || hostOf(item.url),
			snippet: truncate(item.snippet, 300),
		}));
		const generated = await generateSummary(config, mode, { query: request.query, language: request.language, sources }, signal);
		const draft = normaliseDraft(parseJsonObject(generated.text), picked.length, mode);
		if (!draft) {
			console.warn("[ai] model returned no usable draft");
			return { reason: "failed" };
		}
		const answer = buildAnswer({ ...draft, heading: draft.heading || truncate(request.query.trim(), 60) }, mode, picked, generated.model, Date.now());
		if (!answer) {
			console.warn("[ai] draft had no valid citation");
			return { reason: "failed" };
		}
		await cache.put(key, JSON.stringify(answer), TTL_SECONDS[request.window] ?? TTL_SECONDS.any);
		return { answer };
	} catch (error) {
		if (signal?.aborted) throw error;
		console.warn(`[ai] ${mode} failed: ${error instanceof Error ? error.message : String(error)}`);
		return { reason: "failed" };
	}
}
