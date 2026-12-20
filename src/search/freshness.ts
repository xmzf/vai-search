/**
 * Publication age: how old a hit is, whether it is provably outside the time
 * window, and how to show its age.
 *
 * Adapted from Jev Search (https://github.com/superagents-lab/jev-search),
 * MIT License, Copyright (c) 2026 Search1API.
 */
import type { RankedItem } from "./rank.ts";

export interface Publication {
	/** Normalized ISO date, preserving day versus second precision. */
	publishedDate?: string;
	/** Hours since publication; day-only dates use UTC midnight as an estimate. */
	ageHours: number | null;
}

/** Day precision when only a date is known, second precision otherwise. */
export function publication(publishedAt: string | null | undefined, now = Date.now()): Publication {
	if (!publishedAt) return { ageHours: null };
	const dayOnly = publishedAt.length === 10;
	const time = Date.parse(dayOnly ? `${publishedAt}T00:00:00Z` : publishedAt);
	if (Number.isNaN(time)) return { ageHours: null };
	return { publishedDate: publishedAt, ageHours: Math.max(0, (now - time) / 3_600_000) };
}

/** A day-only date may refer to any moment in that UTC day. */
export function isStale({ publishedDate, ageHours }: Publication, maxAgeHours: number): boolean {
	if (ageHours === null) return false;
	const uncertainty = publishedDate?.length === 10 ? 24 : 0;
	return ageHours - uncertainty > maxAgeHours;
}

/**
 * 1.0 for brand new, decaying linearly to 0 at the edge of the window.
 * Unknown age gets a flat prior so it neither wins nor sinks on freshness.
 */
export function freshnessScore(ageHours: number | null, windowHours: number): number {
	// No window: freshness is not a criterion, so every item gets the same value.
	if (!Number.isFinite(windowHours)) return 0.5;
	if (ageHours === null) return 0.35;
	return Math.max(0, Math.min(1, 1 - ageHours / windowHours));
}

/** "just now", "3h ago", "5d ago", "2w ago" or a calendar date. */
export function formatAge(item: Pick<RankedItem, "publishedDate" | "ageHours">): string | null {
	// Show the calendar date instead of inventing an hour of publication.
	if (item.publishedDate?.length === 10) return item.publishedDate;
	if (item.ageHours === null) return null;
	if (item.ageHours < 1) return "just now";
	if (item.ageHours < 48) return `${Math.round(item.ageHours)}h ago`;
	if (item.ageHours < 24 * 14) return `${Math.round(item.ageHours / 24)}d ago`;
	if (item.ageHours < 24 * 90) return `${Math.round(item.ageHours / (24 * 7))}w ago`;
	if (item.ageHours < 24 * 365 * 2) return `${Math.round(item.ageHours / (24 * 30))}mo ago`;
	return `${Math.round(item.ageHours / (24 * 365))}y ago`;
}
