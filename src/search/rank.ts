/**
 * Ordering and duplicate detection for search hits.
 *
 * Adapted from Jev Search (https://github.com/superagents-lab/jev-search),
 * MIT License, Copyright (c) 2026 Search1API.
 */
import type { SourceId } from "./sources.ts";
import { hostOf } from "./text.ts";
import type { ResultKind } from "./types.ts";

/** One hit after scoring. Engine facts are copied from RawResult. */
export interface RankedItem {
	id: string;
	source: SourceId;
	kind: ResultKind;
	title: string;
	url: string;
	snippet: string;
	/** Normalized ISO date or timestamp, keeping its original precision. */
	publishedDate?: string;
	/** Hours since publication; day-only dates use a UTC midnight estimate. */
	ageHours: number | null;
	/** Probability that the item is about what the user asked. 0 until `ranked`. */
	relevance: number;
	/** False while the engine has returned the row but it is not scored yet. */
	ranked: boolean;
	/** 0..1, newer is higher, relative to the chosen window. */
	freshness: number;
	/** Rank within its source, 1-based. */
	position: number;
	/** Engine names that returned this URL. */
	engines: string[];
	/** The site, publication, channel or package index the page belongs to, as the engine named it. */
	publisher?: string | null;
	site?: string | null;
	author?: string | null;
	thumbnail?: string | null;
	icon?: string | null;
	media?: string | null;
	width?: number | null;
	height?: number | null;
	duration?: number | null;
	meta?: Record<string, string | number>;
}

export type SortMode = "best" | "newest";

/**
 * Ordering is exactly what the row shows. Best match: on-topic score, ties
 * broken by how many engines agreed, then engine rank. Newest: known age
 * first, ties by on-topic; unknown age goes last.
 */
export function compareItems(a: RankedItem, b: RankedItem, mode: SortMode): number {
	if (a.ranked !== b.ranked) return a.ranked ? -1 : 1; // unscored rows wait at the bottom
	if (mode === "newest") {
		const aa = a.ageHours ?? Number.POSITIVE_INFINITY;
		const bb = b.ageHours ?? Number.POSITIVE_INFINITY;
		if (aa !== bb) return aa - bb;
	}
	const ra = Math.round(a.relevance * 100);
	const rb = Math.round(b.relevance * 100);
	if (ra !== rb) return rb - ra;
	if (a.engines.length !== b.engines.length) return b.engines.length - a.engines.length;
	return a.position - b.position;
}

export interface Cluster {
	lead: RankedItem;
	others: RankedItem[];
}

const TITLE_NOISE = [
	/\s*[-|–—:]\s*(reddit|hacker news|github|youtube|stack overflow)\s*$/i,
	/\s*:\s*r\/[\w]+\s*(-\s*reddit)?\s*$/i,
	/\s*[-|–—:]\s*stack overflow\s*$/i,
];

/** Lowercased leading words of a title, for spotting the same story twice. */
export function titleKey(title: string): string {
	let text = title.toLowerCase();
	for (const pattern of TITLE_NOISE) text = text.replace(pattern, "");
	return text
		.replace(/[^\p{L}\p{N}]+/gu, " ")
		.trim()
		.split(" ", 8)
		.join(" ");
}

/** Host + path + the query params that identify content, minus tracking noise. */
export function canonicalUrl(url: string): string {
	try {
		const parsed = new URL(url);
		let host = hostOf(parsed);
		if (host === "twitter.com") host = "x.com";
		if (parsed.port) host += `:${parsed.port}`;
		const path = parsed.pathname.replace(/\/+$/, "").toLowerCase();
		if (!parsed.search) return host + path;

		// Retain only identifying parameters. Sort names and re-encode values
		// so that an embedded "&id=" cannot collide with a separate parameter.
		const identifying = new URLSearchParams();
		for (const [key, value] of parsed.searchParams) {
			if (/^(v|id|t|q|doi|item|list)$/.test(key)) identifying.append(key, value);
		}
		if (!identifying.size) return host + path;
		identifying.sort();
		return `${host}${path}?${identifying}`;
	} catch {
		return url;
	}
}

/**
 * Groups near-duplicates (same URL or same normalized title) so one story does
 * not occupy five slots. Ordering is by the lead's composite score.
 */
export function clusterItems(items: RankedItem[], mode: SortMode = "best"): Cluster[] {
	return clusterInOrder([...items].sort((a, b) => compareItems(a, b, mode)));
}

/**
 * Same grouping, but the lead order is the order given. Used while results
 * stream in so rows the reader has already seen do not move.
 */
export function clusterInOrder(items: RankedItem[]): Cluster[] {
	const byUrl = new Map<string, Cluster>();
	const byTitle = new Map<string, Cluster>();
	const clusters: Cluster[] = [];

	for (const item of items) {
		// Only web pages and stories are clustered; images of the same subject are different results.
		if (item.kind === "image") {
			clusters.push({ lead: item, others: [] });
			continue;
		}
		const urlKey = canonicalUrl(item.url);
		const tKey = titleKey(item.title);
		const existing = byUrl.get(urlKey) ?? (tKey ? byTitle.get(tKey) : undefined);
		if (existing) {
			existing.others.push(item);
			// A title match can introduce an alternate URL for this story.
			byUrl.set(urlKey, existing);
			continue;
		}
		const cluster: Cluster = { lead: item, others: [] };
		clusters.push(cluster);
		byUrl.set(urlKey, cluster);
		if (tKey) byTitle.set(tKey, cluster);
	}
	return clusters;
}

/** Below this the judge says "not about what you asked"; such rows are folded away, not deleted. */
export const OFF_TOPIC = 0.3;
