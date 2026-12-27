/**
 * One search as the page holds it: what the judge understood, how each source
 * is doing, and the rows folded and placed as they stream in.
 *
 * The folding reuses the server's own ordering rules so that what the reader
 * sees is stable: a row on screen keeps its place while later sources arrive,
 * the same address from several engines is one row, and near-duplicates are
 * grouped.
 */
import { EMPTY_PLACEMENT, place, type Placement } from "../../src/search/stable-order.ts";
import { clusterInOrder, compareItems, OFF_TOPIC, type RankedItem, type SortMode } from "../../src/search/rank.ts";
import { mergeItems } from "../../src/search/merge.ts";
import type { AiAnswer, PartialAnswer } from "../../src/ai/answer.ts";
import type { SearchEvent } from "../../src/pipeline.ts";
import type { Infobox } from "../../src/search/searxng.ts";
import type { SourceId } from "../../src/search/sources.ts";
import type { SearchParams } from "../router.ts";

export type LaneStatus = "pending" | "found" | "done" | "failed";

export interface LaneState {
	status: LaneStatus;
	/** Rows the source returned, known as soon as it answers. */
	count: number;
	error?: { reason: string; message: string };
}

export type Failure = { kind: "rate" | "server" | "network" | "verification"; message: string };

/** What the AI wrote for this search: an overview (after results) or a full answer. */
export interface AiState {
	mode: "overview" | "full";
	answer?: AiAnswer;
	reason?: "insufficient" | "failed" | "limited";
}

export interface SearchState {
	params: SearchParams;
	status: "searching" | "done" | "error";
	/** True once the response stream has closed, whether or not every event came. */
	ended?: boolean;
	failure?: Failure;
	/** What the judge understood; arrives first. */
	intent?: Extract<SearchEvent, { type: "intent" }>;
	lanes: Partial<Record<SourceId, LaneState>>;
	items: RankedItem[];
	placement: Placement;
	corrections: string[];
	suggestions: string[];
	infobox: Infobox[];
	/** Engines that were asked and did not answer. */
	failed: { source: SourceId; engine: string }[];
	/** Sources this deployment cannot reach. */
	unavailable: SourceId[];
	ai?: AiState;
	/** The latest snapshot while an answer is still streaming. */
	aiPartial?: { mode: "overview" | "full"; answer: PartialAnswer };
	totalMs: number;
	more?: boolean;
}

export function startState(params: SearchParams): SearchState {
	return {
		params,
		status: "searching",
		lanes: {},
		items: [],
		placement: EMPTY_PLACEMENT,
		corrections: [],
		suggestions: [],
		infobox: [],
		failed: [],
		unavailable: [],
		totalMs: 0,
	};
}

export function failedState(state: SearchState, failure: Failure): SearchState {
	// A failed optional overview must not hide completed search results.
	// A full answer can also arrive just before the connection drops.
	if (state.status === "done" || (state.ai?.mode === "full" && state.ai.answer)) {
		return { ...state, status: "done", ended: true, aiPartial: undefined };
	}
	return { ...state, status: "error", ended: true, aiPartial: undefined, failure };
}

export function restoredAnswer(params: SearchParams, answer: AiAnswer): SearchState {
	return { ...startState(params), status: "done", ended: true, ai: { mode: "full", answer } };
}

/** The same search shown in another order, without asking anyone again. */
export function resorted(state: SearchState, sort: SortMode): SearchState {
	if (state.params.sort === sort) return state;
	return {
		...state,
		params: { ...state.params, sort },
		placement: place(EMPTY_PLACEMENT, state.items, sort, true),
	};
}

/** Folds one event from the stream into the state. */
export function reduce(state: SearchState, event: SearchEvent): SearchState {
	switch (event.type) {
		case "intent": {
			const lanes: SearchState["lanes"] = {};
			for (const source of event.sources) lanes[source] = { status: "pending", count: 0 };
			return { ...state, intent: event, lanes };
		}
		case "found": {
			if (state.lanes[event.source]?.status !== "pending") return state;
			return { ...state, lanes: { ...state.lanes, [event.source]: { status: "found", count: event.count } } };
		}
		case "lane": {
			const lane: LaneState = { status: event.error ? "failed" : "done", count: event.items.length };
			if (event.error) lane.error = event.error;
			const lanes = { ...state.lanes, [event.source]: lane };
			if (event.items.length === 0) return { ...state, lanes };
			const items = mergeItems(state.items, event.items);
			return {
				...state,
				items,
				// Rows already placed keep their order; the new ones slot in by score.
				placement: place(state.placement, items, state.params.sort, false),
				lanes,
			};
		}
		case "meta":
			return {
				...state,
				corrections: event.corrections,
				suggestions: event.suggestions,
				infobox: event.infobox,
				failed: event.failed,
				unavailable: [...new Set([...state.unavailable, ...event.unavailable])],
			};
		case "done":
			return { ...state, status: "done", totalMs: event.totalMs, more: event.more };
		case "ai_partial":
			return { ...state, aiPartial: { mode: event.mode, answer: event.answer } };
		case "ai":
			return {
				...state,
				aiPartial: undefined,
				ai: { mode: event.mode, ...(event.answer ? { answer: event.answer } : {}), ...(event.reason ? { reason: event.reason } : {}) },
			};
		default:
			return state;
	}
}

export interface Visible {
	/** One row per distinct result, in display order. */
	leads: RankedItem[];
	/** Rows folded under a lead as near-duplicates. */
	others: Map<string, RankedItem[]>;
	/** Rows the judge scored below "about what was asked"; shown only on request. */
	offTopic: RankedItem[];
}

/** The rows to show: clustered, in display order, off-topic rows kept apart. */
export function visible(state: SearchState): Visible {
	const byId = new Map(state.items.map((item) => [item.id, item]));
	const ordered = state.placement.order.flatMap((id) => {
		const item = byId.get(id);
		return item ? [item] : [];
	});
	const clusters = clusterInOrder(ordered);
	const leads: RankedItem[] = [];
	const others = new Map<string, RankedItem[]>();
	const offTopic: RankedItem[] = [];
	for (const cluster of clusters) {
		if (cluster.lead.ranked && cluster.lead.relevance < OFF_TOPIC) {
			offTopic.push(cluster.lead, ...cluster.others);
			continue;
		}
		leads.push(cluster.lead);
		if (cluster.others.length > 0) others.set(cluster.lead.id, cluster.others);
	}
	return { leads, offTopic, others };
}

/** The rows of one kind, best first, at most `limit`. */
export function ofKind(items: RankedItem[], kinds: readonly string[], limit = Number.POSITIVE_INFINITY): RankedItem[] {
	return items.filter((item) => kinds.includes(item.kind)).slice(0, limit);
}

export const byNewest = (a: RankedItem, b: RankedItem) => compareItems(a, b, "newest");
