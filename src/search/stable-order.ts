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
	const byId = new Map(items.map((item) => [item.id, item]));

	if (modeChanged) {
		const sorted = [...items].sort((a, b) => compareItems(a, b, mode));
		return {
			order: sorted.map((item) => item.id),
			placed: new Set(sorted.filter((item) => item.ranked).map((item) => item.id)),
		};
	}

	const placed = new Set(prev.placed);
	const ranked = prev.order.filter((id) => placed.has(id) && byId.get(id)?.ranked);
	const fresh = items.filter((item) => item.ranked && !placed.has(item.id)).sort((a, b) => compareItems(a, b, mode));
	for (const item of fresh) {
		let at = ranked.length;
		for (let i = 0; i < ranked.length; i += 1) {
			const other = byId.get(ranked[i]!);
			if (other && compareItems(item, other, mode) < 0) {
				at = i;
				break;
			}
		}
		ranked.splice(at, 0, item.id);
		placed.add(item.id);
	}
	const unranked = items.filter((item) => !item.ranked).map((item) => item.id);
	return { order: [...ranked, ...unranked], placed };
}
