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
import type { ResultKind, TimeRange } from "../search/types.ts";
import type { SourceId, WindowId } from "../search/sources.ts";

/** What a request asks for, as far as choosing sources and a time window goes. */
export interface Intent {
	window: { choice: WindowId; confidence: number };
	/** Probability that the user specifically wants each source. */
	sources: Record<SourceId, number>;
	/** Index into the candidates array the caller passed in. */
	query: { index: number; confidence: number };
	/** Candidate that is just the name or title being asked about, for catalogue engines. */
	entity: { index: number; confidence: number };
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
	inferIntent(input: { request: string; candidates: string[]; now: Date }, signal?: AbortSignal): Promise<Intent>;
	selectSpans(context: SpanContext, signal?: AbortSignal): Promise<SpanQueries>;
	/** Probability that each item is about what was asked, keyed by item id. */
	rerank(request: string, items: RerankInput[], signal?: AbortSignal): Promise<Record<string, number>>;
}

export const HEURISTIC = "heuristic";

/** A judge that always answers: the model when it can, the heuristic otherwise. */
export function guarded(config: JudgeConfig | undefined, fallback: Judge = new HeuristicJudge()): Judge {
	if (!config || config.providers.length === 0) return fallback;
	const model = new ModelJudge(config);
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
