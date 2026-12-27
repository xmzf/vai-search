/**
 * Results arrive one engine at a time. The same URL from a second engine is
 * folded into the row we already have: engines are unioned (the agreement
 * bonus in ranking comes from that), the higher relevance wins, and the better
 * rank is kept.
 *
 * Adapted from Jev Search (https://github.com/superagents-lab/jev-search),
 * MIT License, Copyright (c) 2026 Search1API.
 */
import { canonicalUrl, type RankedItem } from "./rank.ts";
import { tidyUrl } from "./text.ts";

export function mergeItems(existing: RankedItem[], incoming: RankedItem[]): RankedItem[] {
	const byUrl = new Map<string, number>();
	const out: RankedItem[] = [];
	for (const batch of [existing, incoming]) {
		for (const item of batch) {
			// A gallery can supply a web result and several different images.
			// Image CDNs also identify files with arbitrary query parameters.
			const key = item.kind === "image" ? `image:${tidyUrl(item.media || item.thumbnail || item.url)}` : canonicalUrl(item.url);
			const index = byUrl.get(key);
			if (index === undefined) {
				byUrl.set(key, out.length);
				out.push(item);
			} else {
				out[index] = mergeRow(out[index]!, item);
			}
		}
	}
	return out;
}

function mergeRow(found: RankedItem, item: RankedItem): RankedItem {
	// Keep the date, age and freshness together. Prefer a structured date,
	// then a known age, preserving the first row on a tie.
	let dated = found;
	if (Boolean(found.publishedDate) !== Boolean(item.publishedDate)) {
		if (item.publishedDate) dated = item;
	} else if (found.ageHours === null && item.ageHours !== null) dated = item;

	const richer = found.snippet.length >= item.snippet.length ? found : item;
	const other = richer === found ? item : found;
	return {
		...found,
		engines: [...new Set([...found.engines, ...item.engines])],
		relevance: Math.max(found.relevance, item.relevance),
		ranked: found.ranked || item.ranked,
		position: Math.min(found.position, item.position),
		publishedDate: dated.publishedDate,
		ageHours: dated.ageHours,
		freshness: dated.freshness,
		snippet: richer.snippet,
		thumbnail: richer.thumbnail ?? other.thumbnail,
		icon: richer.icon ?? other.icon,
		media: richer.media ?? other.media,
		duration: richer.duration ?? other.duration,
		author: richer.author ?? other.author,
		publisher: richer.publisher ?? other.publisher,
		site: richer.site ?? other.site,
		width: richer.width ?? other.width,
		height: richer.height ?? other.height,
		meta: { ...found.meta, ...item.meta },
	};
}
