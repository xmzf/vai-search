/**
 * Display order for a list that grows while the reader is looking at it.
 *
 * Adapted from Jev Search (https://github.com/superagents-lab/jev-search),
 * MIT License, Copyright (c) 2026 Search1API.
 */
import { compareItems, type RankedItem, type SortMode } from "./rank.ts";

export interface Placement {
	/** Ids in display order: score-placed rows first, then unscored rows in arrival order. */
	order: string[];
	/** Ids that have been placed by score. A row that was on screen unscored is not in here yet. */
	placed: Set<string>;
}

export const EMPTY_PLACEMENT: Placement = { order: [], placed: new Set() };

/**
 * Next display order for a list that grows while the reader is looking at it.
 *
 * Rows already placed by score keep their order. A row that is newly scored
 * (including one that was on screen unscored a moment ago) is inserted where
 * its score puts it. Unscored rows wait at the bottom. A sort-mode change
 * re-sorts everything.
 */
export function place(prev: Placement, items: RankedItem[], mode: SortMode, modeChanged: boolean): Placement {
	if (items.length === 0) return EMPTY_PLACEMENT;
	const retained = new Map<string, RankedItem>();
	const fresh: RankedItem[] = [];
	const unranked: string[] = [];
	const placed = new Set<string>();
	for (const item of items) {
		if (!item.ranked) {
			unranked.push(item.id);
			continue;
		}
		// A removed or temporarily unscored row must be placeable again.
		placed.add(item.id);
		if (!modeChanged && prev.placed.has(item.id)) retained.set(item.id, item);
		else fresh.push(item);
	}

	// Merge once, preserving the relative order of visible rows even if
	// their scores changed. Existing rows win ties with new arrivals.
	fresh.sort((a, b) => compareItems(a, b, mode));
	const order: string[] = [];
	let next = 0;
	if (retained.size > 0) {
		for (const id of prev.order) {
			const other = retained.get(id);
			if (!other) continue;
			while (next < fresh.length && compareItems(fresh[next]!, other, mode) < 0) order.push(fresh[next++]!.id);
			order.push(id);
		}
	}
	while (next < fresh.length) order.push(fresh[next++]!.id);
	return { order: order.concat(unranked), placed };
}
