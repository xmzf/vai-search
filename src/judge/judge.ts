/**
 * The judge: whatever decides what a request asks for and how well each hit
 * answers it. Two implementations exist behind this one interface:
 *
 *  - `HeuristicJudge`: built in, always available. Script-aware tokenizing,
 *    bilingual cue words and lexical overlap. No model, no cost, no network.
 *  - `ModelJudge`: a decision model speaking the System One dialect (TypeSafe's
 *    Jev, Cloudflare's Clef, Vercel AI Gateway, OpenAI Decisions). It reads the
 *    request and scores results the way Jev Search does.
 *
 * `guarded()` puts them together: the model is asked first and the heuristic
 * answers whenever the model is not configured, fails or is throttled, so a
 * search is never left unordered.
 */
import { HeuristicJudge } from "./heuristic.ts";
import { ModelJudge, type JudgeConfig, type ProviderId } from "./systemone.ts";
import { hashKey, once, type LaneCache } from "../search/cache.ts";
import type { ResultKind, TimeRange } from "../search/types.ts";
import type { SourceId, WindowId } from "../search/sources.ts";

/** What `inferIntent` reads. */
export interface IntentInput {
	request: string;
	candidates: string[];
	now: Date;
	/**
	 * False when the caller already fixed the sources (a tab or an explicit
	 * choice), so the judge only has to pick a time window and keyword query.
	 */
	chooseSources?: boolean;
}

/** What a request asks for, as far as choosing sources and a time window goes. */
export interface Intent {
	window: { choice: WindowId; confidence: number };
	/** Probability that the user specifically wants each source. */
	sources: Record<SourceId, number>;
	/** Index into the candidates array the caller passed in. */
	query: { index: number; confidence: number };
	/** Candidate that is just the name or title being asked about, for catalogue engines. */
	entity: { index: number; confidence: number };
	/** Probability that a short AI-written overview would help this request. */
	overview: number;
	/** Which judge answered. */
	judge: string;
}

export interface SpanContext {
	request: string;
	sources: readonly SourceId[];
	timeRange?: TimeRange;
}

/** Chosen query per source; sources missing here keep the fallback query. */
export interface SpanQueries {
	queries: Partial<Record<SourceId, string>>;
}

export interface RerankInput {
	id: string;
	source: SourceId;
	kind: ResultKind;
	title: string;
	snippet: string;
	author?: string | null;
	publisher?: string | null;
	meta?: Record<string, string | number>;
}

export interface Judge {
	/** Stable name shown in the progress line. */
	readonly id: string;
	inferIntent(input: IntentInput, signal?: AbortSignal): Promise<Intent>;
	selectSpans(context: SpanContext, signal?: AbortSignal): Promise<SpanQueries>;
	/** Probability that each item is about what was asked, keyed by item id. */
	rerank(request: string, items: RerankInput[], signal?: AbortSignal): Promise<Record<string, number>>;
}

export const HEURISTIC = "heuristic";

/** How long a cached judge decision stays valid, in seconds. */
const INTENT_TTL = 12 * 3600;
const SPANS_TTL = 12 * 3600;
const RERANK_TTL = 6 * 3600;

/**
 * Remembers the model's decisions in the shared cache, keyed by exactly what
 * was asked. A repeated request (a reload, a second page, a popular query)
 * then costs no model tokens at all. Only successful answers pass through here:
 * the heuristic fallback is never cached.
 */
export function cachedJudge(judge: Judge, cache: LaneCache, namespace = ""): Judge {
	const prefix = `judge|v1|${namespace}|`;
	const remember = async <T>(key: string, ttl: number, work: () => Promise<T>): Promise<T> => {
		const stored = await cache.get(key);
		if (stored) {
			try {
				return JSON.parse(stored) as T;
			} catch {
				// A corrupt entry is a miss.
			}
		}
		return once(key, async () => {
			const value = await work();
			await cache.put(key, JSON.stringify(value), ttl);
			return value;
		});
	};
	return {
		id: judge.id,
		inferIntent: (input, signal) =>
			remember(
				// The date takes part because "recent" is judged against `now`.
				`${prefix}intent|${input.now.toISOString().slice(0, 10)}|${input.chooseSources === false ? "fixed" : "ask"}|${input.request}`,
				INTENT_TTL,
				() => judge.inferIntent(input, signal),
			),
		selectSpans: (context, signal) =>
			remember(
				`${prefix}spans|${[...context.sources].sort().join(",")}|${context.timeRange ?? "any"}|${context.request}`,
				SPANS_TTL,
				() => judge.selectSpans(context, signal),
			),
		rerank: (request, items, signal) => {
			const signature = items.map((item) => [item.id, item.source, item.title, item.snippet].join("\u0002")).join("\u0001");
			return remember(`${prefix}rerank|${request}|${hashKey(signature)}`, RERANK_TTL, async () => {
				const scores = await judge.rerank(request, items, signal);
				// Key the stored map by the current row ids, not by whatever the judge returned.
				return Object.fromEntries(items.map((item) => [item.id, scores[item.id] ?? 0]));
			});
		},
	};
}

/** A judge that always answers: the model when it can, the heuristic otherwise. */
export function guarded(
	config: JudgeConfig | undefined,
	fallback: Judge = new HeuristicJudge(),
	cache?: LaneCache,
	namespace = "",
): Judge {
	if (!config || config.providers.length === 0) return fallback;
	const model = cache ? cachedJudge(new ModelJudge(config), cache, namespace) : new ModelJudge(config);
	const via = async <T>(work: () => Promise<T>, recover: () => Promise<T>): Promise<T> => {
		try {
			return await work();
		} catch (error) {
			if (error instanceof Error && error.name === "AbortError") throw error;
			console.warn(`[judge] model failed, using heuristics: ${error instanceof Error ? error.message : String(error)}`);
			return recover();
		}
	};
	return {
		id: "auto",
		inferIntent: (input, signal) => via(() => model.inferIntent(input, signal), () => fallback.inferIntent(input, signal)),
		selectSpans: (context, signal) => via(() => model.selectSpans(context, signal), () => fallback.selectSpans(context, signal)),
		rerank: (request, items, signal) => via(() => model.rerank(request, items, signal), () => fallback.rerank(request, items, signal)),
	};
}

export interface ModelOption {
	id: string;
	label: string;
	provider: ProviderId;
}

/** Distinct models the configured chain can serve, in configured order. */
export function configuredModels(config: JudgeConfig | undefined): ModelOption[] {
	if (!config) return [];
	const options = new Map<string, ModelOption>();
	for (const option of ModelJudge.describe(config)) options.set(option.id, option);
	return [...options.values()];
}

/** Keeps only routes serving the named model; anything else keeps the whole chain. */
export function selectModel(config: JudgeConfig | undefined, model: string | undefined): JudgeConfig | undefined {
	if (!config || !model || model === "auto") return config;
	const providers = ModelJudge.forModel(config, model);
	return providers.length > 0 ? { providers } : config;
}
