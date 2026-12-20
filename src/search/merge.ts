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

const LONGER = <T extends RankedItem>(a: T, b: T): T => (a.snippet.length >= b.snippet.length ? a : b);

export function mergeItems(existing: RankedItem[], incoming: RankedItem[]): RankedItem[] {
	const byUrl = new Map<string, RankedItem>();
	const out: RankedItem[] = [];
	for (const item of existing) {
		byUrl.set(canonicalUrl(item.url), item);
		out.push(item);
	}
	for (const item of incoming) {
		const key = canonicalUrl(item.url);
		const found = byUrl.get(key);
		if (!found) {
			byUrl.set(key, item);
			out.push(item);
			continue;
		}
		// Keep the date and age from the row that knows them. A structured
		// date wins over an unknown age regardless of lane arrival order.
		const dated = (!found.publishedDate && item.publishedDate) || found.ageHours === null ? item : found;
		const richer = LONGER(found, item);
		const merged: RankedItem = {
			...found,
			engines: [...new Set([...found.engines, ...item.engines])],
			relevance: Math.max(found.relevance, item.relevance),
			ranked: found.ranked || item.ranked,
			position: Math.min(found.position, item.position),
			publishedDate: dated.publishedDate,
			ageHours: dated.ageHours,
			freshness: dated.freshness,
			snippet: richer.snippet,
			thumbnail: richer.thumbnail ?? found.thumbnail,
			icon: richer.icon ?? found.icon,
			media: richer.media ?? found.media,
			duration: richer.duration ?? found.duration,
			author: richer.author ?? found.author,
			publisher: richer.publisher ?? found.publisher,
			width: richer.width ?? found.width,
			height: richer.height ?? found.height,
			meta: { ...found.meta, ...item.meta },
		};
		byUrl.set(key, merged);
		out[out.indexOf(found)] = merged;
	}
	return out;
}
