/**
 * AI answers: when one is worth writing, how it is generated and streamed, and
 * how the same question is answered again for anyone else without a second
 * model call.
 *
 * The cache is keyed by answer mode, interface language, time window, prompt
 * version, the normalised question and any follow-up history. A hit is returned
 * as-is; a miss is generated once from the grounding rows, streamed in partial
 * snapshots, and stored for the lifetime of its window.
 *
 * Abuse guards sit on the expensive path only (cache miss): each IP may cause
 * a limited number of generations a day and the whole deployment has a daily
 * ceiling, so one visitor cannot drain the model quota for everyone.
 */
import {
	AI_ANSWER_VERSION,
	AI_PROMPT_VERSION,
	allSources,
	buildAnswer,
	normaliseDraft,
	parseJsonObject,
	pickSources,
	type AiAnswer,
	type AiMode,
	type PartialAnswer,
} from "./answer.ts";
import { streamSummary, summaryConfig, type SummaryConfig } from "./generate.ts";
import { partialAnswer } from "./partial.ts";
import type { PromptHistory } from "./prompt.ts";
import { hashKey, type LaneCache } from "../search/cache.ts";
import type { RankedItem } from "../search/rank.ts";
import type { WindowId } from "../search/sources.ts";
import { hostOf, truncate } from "../search/text.ts";

export interface AiRequest {
	query: string;
	/** The interface language the answer must be written in. */
	language: string;
	window: WindowId;
	items: readonly RankedItem[];
	/** Hashed client address, only for the per-IP daily generation limit. */
	clientId?: string;
	/** Earlier turns of this conversation, oldest first. */
	history?: PromptHistory[];
}

export interface AiOutcome {
	answer?: AiAnswer;
	/**
	 * `insufficient`: too few distinct sources to ground an answer;
	 * `failed`: the model did not produce one;
	 * `limited`: the daily generation allowance is used up.
	 */
	reason?: "insufficient" | "failed" | "limited";
}

export interface AiStep {
	partial?: PartialAnswer;
	outcome?: AiOutcome;
}

export interface AiService {
	/** Streams partial snapshots, ending with one step that carries `outcome`. */
	stream(mode: AiMode, request: AiRequest, signal?: AbortSignal): AsyncGenerator<AiStep>;
	overview(request: AiRequest, signal?: AbortSignal): Promise<AiOutcome>;
	full(request: AiRequest, signal?: AbortSignal): Promise<AiOutcome>;
}

const MAX_SOURCES = 8;
/** Longest raw model output kept, to bound memory if a model goes off the rails. */
const MAX_OUTPUT_CHARS = 24_000;
/** Minimum gap between two partial snapshots. */
const PARTIAL_INTERVAL_MS = 80;

/** Uncached AI conversations allowed per IP per UTC day. */
export const AI_DAILY_PER_IP = 10;
/** Uncached overviews allowed per IP per UTC day (overviews are not conversations). */
export const AI_DAILY_OVERVIEW_PER_IP = 20;
/** Uncached generations allowed across the whole deployment per UTC day. */
export const AI_DAILY_TOTAL = 200;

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
	const history = (request.history ?? []).map((turn) => `${turn.q}\u0001${turn.a}`).join("\u0002");
	const material = history === "" ? query : `${query}\u0000${history}`;
	return `ai|${AI_ANSWER_VERSION}|${AI_PROMPT_VERSION}|${request.language}|${request.window}|${mode}|${hashKey(material)}`;
}

/** Counts an uncached generation against the per-IP and global daily ceilings. */
async function allowGeneration(cache: LaneCache, clientId: string | undefined, mode: AiMode): Promise<boolean> {
	const day = new Date().toISOString().slice(0, 10);
	const totalKey = `aiq|v2|${day}|total`;
	const total = Number.parseInt((await cache.get(totalKey)) ?? "0", 10) || 0;
	if (total >= AI_DAILY_TOTAL) return false;
	const limit = mode === "full" ? AI_DAILY_PER_IP : AI_DAILY_OVERVIEW_PER_IP;
	const ipKey = clientId ? `aiq|v2|${day}|${mode === "full" ? "ip" : "ov"}|${clientId}` : undefined;
	let perIp = 0;
	if (ipKey) {
		perIp = Number.parseInt((await cache.get(ipKey)) ?? "0", 10) || 0;
		if (perIp >= limit) return false;
	}
	// The date is in the key; a 25-hour TTL is enough to let it lapse.
	await cache.put(totalKey, String(total + 1), 25 * 3600);
	if (ipKey) await cache.put(ipKey, String(perIp + 1), 25 * 3600);
	return true;
}

export function aiService(config: SummaryConfig, cache: LaneCache): AiService {
	const collect = async (mode: AiMode, request: AiRequest, signal?: AbortSignal): Promise<AiOutcome> => {
		let outcome: AiOutcome | undefined;
		for await (const step of answerStream(config, cache, mode, request, signal)) {
			if (step.outcome) outcome = step.outcome;
		}
		return outcome ?? { reason: "failed" };
	};
	return {
		stream: (mode, request, signal) => answerStream(config, cache, mode, request, signal),
		overview: (request, signal) => collect("overview", request, signal),
		full: (request, signal) => collect("full", request, signal),
	};
}

export function createAiService(env: unknown, cache: LaneCache): AiService | undefined {
	const config = summaryConfig(env);
	return config ? aiService(config, cache) : undefined;
}

async function* answerStream(
	config: SummaryConfig,
	cache: LaneCache,
	mode: AiMode,
	request: AiRequest,
	signal?: AbortSignal,
): AsyncGenerator<AiStep> {
	const picked = pickSources(request.items, MAX_SOURCES);
	const hosts = new Set(picked.map((item) => hostOf(item.url).toLowerCase())).size;
	// An overview is shown only when several sites back it; a full answer needs at least one.
	if (picked.length === 0 || (mode === "overview" ? picked.length < 3 || hosts < 3 : hosts < 1)) {
		yield { outcome: { reason: "insufficient" } };
		return;
	}

	const key = cacheKey(mode, request);
	const stored = await cache.get(key);
	if (stored) {
		try {
			const answer = JSON.parse(stored) as AiAnswer;
			if (answer && answer.version === AI_ANSWER_VERSION && answer.mode === mode) {
				yield { outcome: { answer: { ...answer, cached: true } } };
				return;
			}
		} catch {
			// A corrupt entry is a miss.
		}
	}

	if (!(await allowGeneration(cache, request.clientId, mode))) {
		yield { outcome: { reason: "limited" } };
		return;
	}

	try {
		const sources = picked.map((item, index) => ({
			n: index + 1,
			title: item.title,
			url: item.url,
			site: item.publisher || hostOf(item.url),
			snippet: truncate(item.snippet, 300),
		}));
		const candidateSources = allSources(picked);
		let raw = "";
		let lastEmit = 0;
		let lastSignature = "";
		for await (const delta of streamSummary(
			config,
			mode,
			{ query: request.query, language: request.language, sources, history: request.history },
			signal,
		)) {
			raw += delta;
			if (raw.length > MAX_OUTPUT_CHARS) throw new Error("summary output too long");
			const now = Date.now();
			if (now - lastEmit < PARTIAL_INTERVAL_MS) continue;
			const partial = { ...partialAnswer(raw, mode, picked.length, picked), sources: candidateSources };
			const signature = `${partial.heading}\u0000${partial.summary}\u0000${JSON.stringify(partial.sections)}`;
			if (signature === lastSignature) continue;
			lastSignature = signature;
			lastEmit = now;
			yield { partial };
		}

		const draft = normaliseDraft(parseJsonObject(raw), picked.length, mode);
		if (!draft) {
			console.warn("[ai] model returned no usable draft");
			yield { outcome: { reason: "failed" } };
			return;
		}
		const answer = buildAnswer(
			{ ...draft, heading: draft.heading || truncate(request.query.trim(), 60) },
			mode,
			picked,
			config.model,
			Date.now(),
		);
		if (!answer) {
			console.warn("[ai] draft had no valid citation");
			yield { outcome: { reason: "failed" } };
			return;
		}
		// One last snapshot so the full text is on screen before the final event.
		const last = partialAnswer(raw, mode, picked.length, picked);
		if (last.heading !== "" || last.summary !== "" || last.sections.length > 0) {
			yield { partial: { ...last, sources: answer.sources } };
		}
		await cache.put(key, JSON.stringify(answer), TTL_SECONDS[request.window] ?? TTL_SECONDS.any);
		yield { outcome: { answer } };
	} catch (error) {
		if (signal?.aborted) throw error;
		console.warn(`[ai] ${mode} failed: ${error instanceof Error ? error.message : String(error)}`);
		yield { outcome: { reason: "failed" } };
	}
}
