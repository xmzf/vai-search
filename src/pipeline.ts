/**
 * The whole search as a stream of events: first what the judge understood (so
 * the page can show chips immediately), then each source's rows as soon as its
 * engine answers, then those rows scored, then a summary. Lanes are not waited
 * on together: the client folds them by URL.
 *
 * One lane is one request: one per source, so that an engine which stalls or
 * is turned away holds back only its own rows.
 *
 * Adapted from Jev Search (https://github.com/superagents-lab/jev-search),
 * MIT License, Copyright (c) 2026 Search1API.
 */
import { buildCandidates } from "./judge/candidates.ts";
import type { Intent, Judge } from "./judge/judge.ts";
import type { AiAnswer, PartialAnswer } from "./ai/answer.ts";
import type { AiOutcome, AiService } from "./ai/service.ts";
import type { PromptHistory } from "./ai/prompt.ts";
import { laneCache, once, type LaneCache } from "./search/cache.ts";
import { searchDirect } from "./search/direct.ts";
import { hasOperators, resultFilter, searchConstraints, type DateRange } from "./search/constraints.ts";
import { freshnessScore, isStale, publication } from "./search/freshness.ts";
import { enrichKnowledge } from "./search/knowledge.ts";
import { mergeItems } from "./search/merge.ts";
import type { RankedItem } from "./search/rank.ts";
import { toSimplified, simplifiedChinese } from "./search/script.ts";
import { searchSearxng, type Infobox, type SearxngConfig, type SearxngResponse } from "./search/searxng.ts";
import {
	DEFAULT_SOURCE_IDS,
	DEFAULT_WINDOW,
	SOURCE_IDS,
	isTabId,
	sourceById,
	sourceAvailable,
	sourcesOf,
	windowById,
	type DirectEngineId,
	type SourceId,
	type VerticalId,
	type WindowId,
} from "./search/sources.ts";
import { hostOf, normalizeWhitespace } from "./search/text.ts";
import { engineError, type EngineError, type EngineQuery, type RawResult } from "./search/types.ts";
import { MAX_PAGE } from "./api/search-protocol.ts";

export interface SearchInput extends DateRange {
	request: string;
	/** `all` lets the judge choose; a tab searches that tab's sources. */
	vertical?: string;
	/** Explicit user choice; undefined lets the judge decide. */
	window?: WindowId;
	/** Explicit user choice; undefined lets the judge or the tab decide. */
	sources?: SourceId[];
	/** Query language tag, e.g. `zh-CN`; `auto` lets engines decide. */
	language?: string;
	/** The interface language the AI answer must be written in. */
	replyLanguage?: string;
	/** Earlier AI turns for a follow-up question. */
	history?: PromptHistory[];
	/** Hashed client address for the AI daily generation limit. */
	clientId?: string;
	page?: number;
	safeSearch?: 0 | 1 | 2;
	/** The AI tab: answer the request in prose instead of a list of links. */
	ai?: boolean;
}

export interface PipelineDeps {
	judge: Judge;
	/** SearXNG backend on the VPS; absent means its sources are unavailable. */
	searxng?: SearxngConfig;
	cache?: LaneCache;
	/** Language model for AI answers; absent means no AI overview or AI tab answer. */
	ai?: AiService;
	now?: () => Date;
}

export type QueryOrigin = "judge" | "intent" | "request";

export interface IntentEvent {
	type: "intent";
	request: string;
	/** Keyword query of the first chosen source, for one-line summaries; see `queries` for each source. */
	query: string;
	/** Query each chosen source's engine receives. */
	queries: Partial<Record<SourceId, string>>;
	/** Where each source's query came from; `request` means the words as typed. */
	queryFrom: Partial<Record<SourceId, QueryOrigin>>;
	window: WindowId;
	sources: SourceId[];
	vertical: VerticalId;
	inferred: { window: Intent["window"]; sources: Intent["sources"] };
	intentMs: number;
	/** Judge that interpreted the request. */
	judge: string;
	language: string;
	/** True when an AI overview may follow after the results (the "all" tab). */
	overview: boolean;
}

/** An engine has answered; the UI shows its count while the judge scores its rows. */
export interface FoundEvent {
	type: "found";
	source: SourceId;
	count: number;
	searchMs: number;
}

export interface LaneError {
	/** One of our reasons, so the UI can explain without the engine's words. */
	reason: NonNullable<EngineError["reason"]>;
	message: string;
}

export interface LaneEvent {
	type: "lane";
	source: SourceId;
	/** Scored results from this source; empty when it failed. */
	items: RankedItem[];
	/** Rows the engine returned but which were provably older than the window. */
	stale: number;
	searchMs: number;
	/** Judge round trip for this lane's rows. */
	scoreMs: number;
	error?: LaneError;
}

export interface MetaEvent {
	type: "meta";
	/** "Did you mean" spellings. */
	corrections: string[];
	/** Related searches. */
	suggestions: string[];
	infobox: Infobox[];
	/** Engines that were asked and did not answer, by source. */
	failed: { source: SourceId; engine: string }[];
	/** Sources this deployment cannot reach at all. */
	unavailable: SourceId[];
}

export interface DoneEvent {
	type: "done";
	totalMs: number;
	/** At least one engine returned a full page and can be asked for another. */
	more?: boolean;
}

/** One streaming snapshot of an answer that is still being written. */
export interface AiPartialEvent {
	type: "ai_partial";
	mode: "overview" | "full";
	answer: PartialAnswer;
}

/** An AI-written overview (after results on the "all" tab) or full answer (on the AI tab). */
export interface AiEvent {
	type: "ai";
	mode: "overview" | "full";
	answer?: AiAnswer;
	reason?: "insufficient" | "failed" | "limited";
}

export type SearchEvent = IntentEvent | FoundEvent | LaneEvent | MetaEvent | DoneEvent | AiPartialEvent | AiEvent;

/** Probability above which the judge's source choice counts. */
const SOURCE_PROB_THRESHOLD = 0.6;
/** Probability at or above which an AI overview is worth writing for the "all" tab. */
const OVERVIEW_THRESHOLD = 0.5;
/** Engines apply time filters loosely; drop anything provably older than this multiple of the window. */
const WINDOW_TOLERANCE = 1.5;

interface Lane {
	id: string;
	sources: SourceId[];
	/** SearXNG engine names for a SearXNG lane. */
	engines?: string[];
	/** Direct engine for a direct lane. */
	direct?: DirectEngineId;
}

interface LaneMeta {
	corrections: string[];
	suggestions: string[];
	infobox: Infobox[];
	failed: string[];
}

interface LaneOutput {
	items: RawResult[];
	meta: LaneMeta;
}

function emptyMeta(): LaneMeta {
	return { corrections: [], suggestions: [], infobox: [], failed: [] };
}

export function isVerticalId(value: string | undefined): value is VerticalId {
	return value === "all" || isTabId(value);
}

export async function* askStream(deps: PipelineDeps, input: SearchInput, signal?: AbortSignal): AsyncGenerator<SearchEvent> {
	const started = performance.now();
	const now = deps.now ? deps.now() : new Date();
	const request = input.request.trim();
	// A follow-up ("when was it founded?") has no subject of its own: retrieval
	// runs on the previous question plus the follow-up, while the answer prompt
	// still sees the follow-up alone and the conversation history.
	const previous = input.history && input.history.length > 0 ? input.history[input.history.length - 1]!.q.trim() : "";
	const operators = searchConstraints(request);
	const constrained = hasOperators(operators);
	const previousTerms = previous ? searchConstraints(previous).terms : "";
	const retrievalRequest = [previousTerms, operators.terms].filter(Boolean).join(" ");
	const includeResult = resultFilter(operators, input);
	const candidates = buildCandidates(retrievalRequest);
	const language = input.language ?? "auto";
	const page = Math.max(1, input.page ?? 1);
	const safeSearch = input.safeSearch ?? 0;

	// 1. Understand the request.
	const vertical: VerticalId = isVerticalId(input.vertical) ? input.vertical : "all";
	// A tab or an explicit source list already fixes the sources; only the open
	// "all" tab asks the judge which ones to use.
	const chooseSources = vertical === "all" && !(input.sources && input.sources.length > 0);
	const intent = await deps.judge.inferIntent({ request: retrievalRequest, candidates, now, chooseSources }, signal);
	const window = input.from || input.to ? "any" : input.window ?? intent.window.choice ?? DEFAULT_WINDOW;
	const wantsOverview = Boolean(deps.ai && !input.ai && page === 1 && vertical === "all" && intent.overview >= OVERVIEW_THRESHOLD);

	// 2. Choose sources: explicit choice, then the tab, then the judge.
	let chosen: SourceId[];
	if (input.sources && input.sources.length > 0) {
		chosen = [...new Set(input.sources)];
	} else if (vertical !== "all") {
		chosen = sourcesOf(vertical)
			.filter((source) => source.defaultOn)
			.map((source) => source.id);
	} else {
		const wanted = SOURCE_IDS.filter((id) => intent.sources[id] >= SOURCE_PROB_THRESHOLD);
		chosen = wanted.length > 0 ? wanted : [...DEFAULT_SOURCE_IDS];
	}
	if (safeSearch !== 0 && !input.sources?.length && !chosen.some((id) => sourceById(id).safeSearch)) {
		chosen = sourcesOf(vertical === "all" ? "web" : vertical).filter((source) => source.safeSearch).map((source) => source.id);
	}
	const available = chosen.filter((id) => {
		const source = sourceById(id);
		return sourceAvailable(source, Boolean(deps.searxng)) && (safeSearch === 0 || Boolean(source.safeSearch));
	});
	const unavailable = chosen.filter((id) => !available.includes(id));
	chosen = available;
	const win = windowById(window);
	const maxAge = win.hours * WINDOW_TOLERANCE;

	// 3. Per-source query: the judge's span of the user's own words, else the
	//    intent's candidate pick, else the request as typed.
	const spans = await deps.judge.selectSpans({ request: retrievalRequest, sources: chosen, timeRange: win.timeRange }, signal);
	const queries: IntentEvent["queries"] = {};
	const queryFrom: IntentEvent["queryFrom"] = {};
	const intentQuery = candidates[intent.query.index];
	const entityQuery = candidates[intent.entity.index] ?? intentQuery;
	for (const source of chosen) {
		const supportsOperators = source === "duckduckgo" || source === "brave";
		if (constrained && supportsOperators) {
			queries[source] = [previousTerms, request].filter(Boolean).join(" ");
			queryFrom[source] = "request";
			continue;
		}
		const span = spans.queries[source];
		const picked = sourceById(source).entityQuery ? entityQuery : intentQuery;
		queries[source] = span ?? picked ?? retrievalRequest;
		queryFrom[source] = span ? "judge" : picked && picked !== retrievalRequest ? "intent" : "request";
	}
	const queryFor = (source: SourceId): string => queries[source] ?? retrievalRequest;

	yield {
		type: "intent",
		request,
		query: queryFor(chosen[0] ?? "duckduckgo"),
		queries,
		queryFrom,
		window,
		sources: chosen,
		vertical,
		inferred: { window: intent.window, sources: intent.sources },
		intentMs: Math.round(performance.now() - started),
		judge: intent.judge,
		language,
		overview: wantsOverview,
	};

	// 4. One lane per request, one per source: an engine that stalls or is
	//    turned away then holds back only its own rows, not its whole tab.
	const lanes: Lane[] = [];
	for (const source of chosen) {
		const definition = sourceById(source);
		if (definition.direct) lanes.push({ id: `direct:${definition.direct}`, sources: [source], direct: definition.direct });
		else lanes.push({ id: `sx:${source}`, sources: [source], engines: [...(definition.sxng ?? [])] });
	}
	const owner = new Map<string, SourceId>();
	for (const lane of lanes) {
		for (const source of lane.sources) {
			const definition = sourceById(source);
			for (const engine of definition.sxng ?? []) owner.set(engine, source);
			if (definition.direct) owner.set(definition.direct, source);
		}
	}

	const found: FoundEvent[] = [];
	let more = false;
	// The Wikipedia card being filled in, once the article is in.
	let knowledge: Promise<Infobox> | undefined;
	let wake: (() => void) | null = null;
	const announce = (event: FoundEvent) => {
		found.push(event);
		wake?.();
	};

	const runLane = async (lane: Lane): Promise<{ key: string; events: LaneEvent[]; meta: LaneMeta }> => {
		const t0 = performance.now();
		// A one-source lane gets the time window only when that source can apply one;
		// several engines (github, stackoverflow, ...) answer with zero rows otherwise.
		const timeRange = sourceById(lane.sources[0]!).timeFilter ? win.timeRange : undefined;
		const engineQuery: EngineQuery = {
			query: queryFor(lane.sources[0]!),
			language,
			timeRange,
			page,
			// The APIs cap their own lists at eight; a Yahoo! JAPAN page has ten results.
			maxResults: lane.direct && lane.direct !== "yahoo" ? 8 : 10,
			safeSearch,
		};
		let output: LaneOutput;
		try {
			output = await fetchLane(deps, lane, engineQuery, signal, now.getTime());
		} catch (error) {
			const failure = toLaneError(error);
			const searchMs = Math.round(performance.now() - t0);
			return {
				key: lane.id,
				events: lane.sources.map((source) => ({ type: "lane", source, items: [], stale: 0, searchMs, scoreMs: 0, error: failure })),
				meta: emptyMeta(),
			};
		}
		const searchMs = Math.round(performance.now() - t0);
		if (page < MAX_PAGE && output.items.length >= engineQuery.maxResults) more = true;

		// Split the rows by the source whose engine returned them.
		const bySource = new Map<SourceId, RankedItem[]>();
		const staleCount = new Map<SourceId, number>();
		for (const source of lane.sources) {
			bySource.set(source, []);
			staleCount.set(source, 0);
		}
		for (const raw of output.items) {
			const source = owner.get(raw.engine);
			if (!source) continue;
			const list = bySource.get(source);
			if (!list) continue;
			if (!includeResult(raw)) continue;
			const age = publication(raw.publishedAt, now.getTime());
			if (isStale(age, maxAge)) {
				staleCount.set(source, (staleCount.get(source) ?? 0) + 1); // maxAge is Infinity for 'any'
				continue;
			}
			list.push({
				id: `${source}:${raw.engine}:${list.length + 1}`,
				source,
				kind: raw.kind,
				title: raw.title,
				url: raw.url,
				snippet: raw.snippet,
				publishedDate: age.publishedDate,
				ageHours: age.ageHours,
				relevance: 0,
				ranked: false,
				freshness: freshnessScore(age.ageHours, win.hours),
				position: list.length + 1,
				engines: [raw.engine],
				publisher: raw.source,
				site: hostOf(raw.url),
				author: raw.author,
				thumbnail: raw.thumbnail,
				icon: raw.icon,
				media: raw.media,
				width: raw.width,
				height: raw.height,
				duration: raw.duration,
				meta: raw.meta,
			});
		}
		for (const source of lane.sources) {
			const items = bySource.get(source)!;
			if (items.length > 0) announce({ type: "found", source, count: items.length, searchMs });
		}

		// 5. Score this lane's rows against the original request.
		const t1 = performance.now();
		const items = lane.sources.flatMap((source) => bySource.get(source)!);
		let failure: LaneError | undefined;
		if (items.length > 0) {
			try {
				// Meanwhile, for a reader who writes simplified characters, the titles of a
				// Chinese Wikipedia lane are converted. The card keeps the article's own title.
				const converting =
					lane.direct === "wikipedia" && simplifiedChinese(language)
						? toSimplified(
								items.map((item) => item.title),
								signal,
							).catch(() => undefined)
						: undefined;
				const [relevance, converted] = await Promise.all([
					deps.judge.rerank(
						retrievalRequest,
						items.map((item) => ({
							id: item.id,
							source: item.source,
							kind: item.kind,
							title: item.title,
							snippet: item.snippet,
							author: item.author,
							publisher: item.publisher,
							meta: item.meta,
						})),
						signal,
					),
					converting,
				]);
				for (const item of items) {
					item.relevance = relevance[item.id] ?? 0;
					item.ranked = true;
					if (converted) item.title = converted.get(normalizeWhitespace(item.title)) ?? item.title;
				}
			} catch (error) {
				failure = toLaneError(error);
			}
		}
		const scoreMs = Math.round(performance.now() - t1);
		const events = lane.sources.map((source) => {
			const items = bySource.get(source)!;
			const definition = sourceById(source);
			const engineFailed = items.length === 0 && (definition.sxng ?? []).some((engine) => output.meta.failed.includes(engine));
			const error = failure ?? (engineFailed ? { reason: "blocked" as const, message: `${definition.label} did not answer` } : undefined);
			return { type: "lane", source, items, stale: staleCount.get(source) ?? 0, searchMs, scoreMs, ...(error ? { error } : {}) } satisfies LaneEvent;
		});
		// A card stays only when its article is among the rows asked for here, and is what they are about.
		const meta: LaneMeta = { ...output.meta, infobox: output.meta.infobox.filter((box) => isTheSubject(box, items)) };
		// The Wikipedia card is filled in from the article and Wikidata while
		// the judge scores; rows never wait for it.
		if (meta.infobox[0] && lane.direct === "wikipedia") {
			knowledge ??= enrichKnowledge(meta.infobox[0], language, { cache: deps.cache, ...(signal ? { signal } : {}) });
		}
		return { key: lane.id, events, meta };
	};

	const meta: MetaEvent = { type: "meta", corrections: [], suggestions: [], infobox: [], failed: [], unavailable };
	let collected: RankedItem[] = [];
	const inFlight = new Map<string, Promise<{ key: string; events: LaneEvent[]; meta: LaneMeta }>>();
	for (const lane of lanes) {
		inFlight.set(lane.id, runLane(lane).then((result) => ({ ...result, key: lane.id })));
	}
	while (inFlight.size > 0) {
		// Wake on whichever comes first: an engine answering, or a lane fully scored.
		const wakeup = new Promise<void>((resolve) => {
			wake = resolve;
		});
		const next = await Promise.race([Promise.race(inFlight.values()), wakeup]);
		wake = null;
		while (found.length > 0) yield found.shift()!;
		if (next) {
			inFlight.delete(next.key);
			for (const event of next.events) {
				yield event;
				collected = mergeItems(collected, event.items);
				const source = sourceById(event.source);
				if (event.items.length === 0) {
					for (const engine of source.sxng ?? []) {
						if (next.meta.failed.includes(engine)) meta.failed.push({ source: event.source, engine });
					}
				}
			}
			if (!constrained) {
				meta.corrections.push(...next.meta.corrections);
				meta.suggestions.push(...next.meta.suggestions);
			}
			if (next.meta.infobox.length > 0) meta.infobox.push(...next.meta.infobox);
		}
	}

	// The card arrives with the other page-wide notes, which already wait for every source.
	if (knowledge) {
		const card = await knowledge.catch(() => null);
		if (card) meta.infobox = [card];
	}
	if (meta.corrections.length + meta.suggestions.length + meta.infobox.length + meta.failed.length + meta.unavailable.length > 0) {
		yield { ...meta, corrections: [...new Set(meta.corrections)].slice(0, 3), suggestions: [...new Set(meta.suggestions)].slice(0, 8), infobox: meta.infobox.slice(0, 1) };
	}

	const aiInput = {
		query: request,
		language: input.replyLanguage ?? language,
		window,
		items: collected,
		cacheable: !constrained && !input.from && !input.to && !input.sources?.length && safeSearch === 0,
		...(input.clientId ? { clientId: input.clientId } : {}),
		...(input.history && input.history.length > 0 ? { history: input.history } : {}),
	};
	if (input.ai) {
		// The AI tab: the written answer is the result, streamed before `done`.
		let outcome: AiOutcome = { reason: "failed" };
		if (deps.ai) {
			try {
				for await (const step of deps.ai.stream("full", aiInput, signal)) {
					if (step.partial) yield { type: "ai_partial", mode: "full", answer: step.partial };
					if (step.outcome) outcome = step.outcome;
				}
			} catch (error) {
				if (signal?.aborted) throw error;
				console.warn(`[ai] full answer failed: ${error instanceof Error ? error.message : String(error)}`);
			}
		}
		yield outcome.answer ? { type: "ai", mode: "full", answer: outcome.answer } : { type: "ai", mode: "full", reason: outcome.reason ?? "failed" };
		yield { type: "done", totalMs: Math.round(performance.now() - started), more };
		return;
	}

	yield { type: "done", totalMs: Math.round(performance.now() - started), more };

	// The "all" tab: results are already on screen; an overview streams in after.
	if (wantsOverview && deps.ai) {
		try {
			let outcome: AiOutcome = { reason: "failed" };
			for await (const step of deps.ai.stream("overview", aiInput, signal)) {
				if (step.partial) yield { type: "ai_partial", mode: "overview", answer: step.partial };
				if (step.outcome) outcome = step.outcome;
			}
			yield outcome.answer ? { type: "ai", mode: "overview", answer: outcome.answer } : { type: "ai", mode: "overview", reason: outcome.reason ?? "failed" };
		} catch (error) {
			if (signal?.aborted) return;
			console.warn(`[ai] overview failed: ${error instanceof Error ? error.message : String(error)}`);
			yield { type: "ai", mode: "overview", reason: "failed" };
		}
	}
}

/** Runs a lane through the cache; identical requests in flight share one engine call. */
function fetchLane(deps: PipelineDeps, lane: Lane, query: EngineQuery, signal?: AbortSignal, now = Date.now()): Promise<LaneOutput> {
	const engines = lane.engines ?? [];
	// Bump the version whenever what a lane stores changes shape, so rows
	// cached under the previous layout are not served.
	const key = [
		"v3",
		lane.id,
		query.language,
		query.timeRange ?? "any",
		query.page,
		query.safeSearch,
		engines.join(","),
		query.query.trim().toLowerCase(),
	].join("|");
	return once(key, async () => {
		const cached = await deps.cache?.get(key);
		if (cached) {
			try {
				return JSON.parse(cached) as LaneOutput;
			} catch {
				// A corrupt entry is a miss.
			}
		}
		let output: LaneOutput;
		if (lane.direct) {
			const items = await searchDirect(lane.direct, query, signal, deps.searxng);
			// The lead Wikipedia article doubles as the knowledge panel beside the results.
			const infobox = lane.direct === "wikipedia" ? wikipediaInfobox(items) : [];
			output = { items, meta: { ...emptyMeta(), infobox } };
		} else if (deps.searxng) {
			const response: SearxngResponse = await searchSearxng(deps.searxng, engines, query, signal, now);
			output = { items: response.items, meta: { corrections: response.corrections, suggestions: response.suggestions, infobox: response.infoboxes, failed: response.failed } };
		} else {
			throw engineError("unavailable", "SearXNG is not configured");
		}
		// Lanes are cached by query, engine and window; recent windows expire sooner.
		// One that came back empty is not kept, or a quiet minute at an engine would last for hours.
		const ttl = query.timeRange ? { day: 600, week: 1800, month: 3600, year: 3600 }[query.timeRange] : 6 * 3600;
		if (output.items.length > 0) await deps.cache?.put(key, JSON.stringify(output), ttl);
		return output;
	});
}

/** How sure the judge must be that an article is what a search was about before it is given a card. */
const CARD_RELEVANCE = 0.5;

/** Whether the card's article is among a lane's rows and is what the search was about. */
function isTheSubject(box: Infobox, items: RankedItem[]): boolean {
	const row = items.find((item) => item.url === box.url);
	// A lane the judge could not score keeps the head of its list.
	return row !== undefined && (!row.ranked || row.relevance >= CARD_RELEVANCE);
}

/** The lead Wikipedia article, as the panel an infobox engine would provide. */
function wikipediaInfobox(items: RawResult[]): Infobox[] {
	const lead = items.find((item) => item.engine === "wikipedia" && item.kind === "reference" && item.snippet.length >= 80);
	if (!lead) return [];
	return [{ id: lead.url, title: lead.title, content: lead.snippet, thumbnail: lead.thumbnail ?? null, url: lead.url }];
}

function toLaneError(error: unknown): LaneError {
	if (!(error instanceof Error)) return { reason: "unavailable", message: "Search failed" };
	const reason = (error as EngineError).reason;
	if (reason) return { reason, message: error.message };
	if (error.name === "AbortError") throw error;
	return { reason: "unavailable", message: error.message };
}

// ---------------------------------------------------------------------------
// Non-streaming convenience for tests and scripts.
// ---------------------------------------------------------------------------

export interface SearchOutput extends Omit<IntentEvent, "type"> {
	/** Lanes folded by URL, in source order then engine rank. */
	items: RankedItem[];
	lanes: LaneEvent[];
	meta: MetaEvent;
	ai?: AiEvent;
	totalMs: number;
}

export async function runSearch(deps: PipelineDeps, input: SearchInput, signal?: AbortSignal): Promise<SearchOutput> {
	let intent: IntentEvent | undefined;
	let items: RankedItem[] = [];
	const lanes: LaneEvent[] = [];
	let meta: MetaEvent = { type: "meta", corrections: [], suggestions: [], infobox: [], failed: [], unavailable: [] };
	let ai: AiEvent | undefined;
	let totalMs = 0;
	for await (const event of askStream(deps, input, signal)) {
		if (event.type === "intent") intent = event;
		else if (event.type === "found") continue;
		else if (event.type === "lane") {
			lanes.push(event);
			items = mergeItems(items, event.items);
		} else if (event.type === "meta") meta = event;
		else if (event.type === "ai_partial") continue;
		else if (event.type === "ai") ai = event;
		else totalMs = event.totalMs;
	}
	if (!intent) throw new Error("stream ended without intent");
	const { type: _type, ...rest } = intent;
	const order = new Map(intent.sources.map((source, i) => [source, i]));
	items.sort((a, b) => (order.get(a.source) ?? 0) - (order.get(b.source) ?? 0) || a.position - b.position);
	return { ...rest, items, lanes, meta, ...(ai ? { ai } : {}), totalMs };
}
