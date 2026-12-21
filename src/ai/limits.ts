/**
 * Daily AI limits, counted atomically in D1 (SQLite) so a burst of parallel
 * requests cannot slip past the caps the way approximate edge counters can.
 * A KV implementation of the same tiny interface is the fallback for local
 * development and tests, where no D1 binding exists.
 *
 * Keys carry the UTC date and the hashed client address, so counters reset at
 * UTC midnight and the raw IP is never stored.
 */
import type { AiMode } from "./answer.ts";
import type { LaneCache } from "../search/cache.ts";

export interface LimitStore {
	/** Counts one use of `key`; resolves true while the total stays within `limit`. */
	take(key: string, limit: number): Promise<boolean>;
}

export interface D1PreparedLike {
	bind(...values: unknown[]): D1PreparedLike;
	first<T = Record<string, unknown>>(): Promise<T | null>;
	run(): Promise<unknown>;
}

export interface D1Like {
	prepare(query: string): D1PreparedLike;
}

/** AI-tab turns allowed per IP per minute. */
export const AI_PER_MINUTE_PER_IP = 8;
/** AI-tab conversations allowed per IP per UTC day (every question and follow-up). */
export const AI_DAILY_CONVERSATIONS = 10;
/** Uncached full answers allowed per IP per UTC day (defence in depth under the above). */
export const AI_DAILY_PER_IP = 10;
/** Uncached overviews allowed per IP per UTC day (overviews are not conversations). */
export const AI_DAILY_OVERVIEW_PER_IP = 20;
/** Uncached generations allowed across the whole deployment per UTC day. */
export const AI_DAILY_TOTAL = 200;

export function utcDay(now: Date = new Date()): string {
	return now.toISOString().slice(0, 10);
}

const prepared = new WeakMap<object, Promise<void>>();

/** D1-backed store: one atomic upsert-with-cap statement per count. */
export function d1LimitStore(db: D1Like): LimitStore {
	const ensure = (): Promise<void> => {
		let ready = prepared.get(db as object);
		if (!ready) {
			ready = db
				.prepare("CREATE TABLE IF NOT EXISTS ai_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL)")
				.run()
				.then(() => undefined)
				.catch((error) => {
					prepared.delete(db as object);
					throw error;
				});
			prepared.set(db as object, ready);
		}
		return ready;
	};
	return {
		async take(key: string, limit: number): Promise<boolean> {
			await ensure();
			const row = await db
				.prepare(
					"INSERT INTO ai_limits (key, count) VALUES (?1, 1) ON CONFLICT(key) DO UPDATE SET count = count + 1 WHERE ai_limits.count < ?2 RETURNING count",
				)
				.bind(key, limit)
				.first<{ count: number }>();
			return row !== null && row !== undefined;
		},
	};
}

/** KV-backed fallback for local development and tests (approximate under races). */
export function kvLimitStore(cache: LaneCache): LimitStore {
	return {
		async take(key: string, limit: number): Promise<boolean> {
			const current = Number.parseInt((await cache.get(key)) ?? "0", 10) || 0;
			if (current >= limit) return false;
			await cache.put(key, String(current + 1), 25 * 3600);
			return true;
		},
	};
}

function isD1(value: unknown): value is D1Like {
	return typeof value === "object" && value !== null && typeof (value as D1Like).prepare === "function";
}

/** D1 when the deployment has it, with the KV store as a safety net on errors. */
export function createLimitStore(env: unknown, cache: LaneCache): LimitStore {
	const fields = typeof env === "object" && env !== null ? (env as Record<string, unknown>) : {};
	const fallback = kvLimitStore(cache);
	if (!isD1(fields.AI_LIMITS)) return fallback;
	const primary = d1LimitStore(fields.AI_LIMITS);
	return {
		async take(key, limit) {
			try {
				return await primary.take(key, limit);
			} catch (error) {
				console.warn(`[limits] D1 failed, using KV fallback: ${error instanceof Error ? error.message : String(error)}`);
				return fallback.take(key, limit);
			}
		},
	};
}

/** Counts one AI-tab turn: per-minute burst guard first, then the daily 10 conversations. */
export async function takeConversationTurn(store: LimitStore, clientId: string | undefined, now: Date = new Date()): Promise<boolean> {
	const id = clientId ?? "anonymous";
	const minute = Math.floor(now.getTime() / 60_000);
	if (!(await store.take(`min|${minute}|${id}`, AI_PER_MINUTE_PER_IP))) return false;
	return store.take(`conv|${utcDay(now)}|${id}`, AI_DAILY_CONVERSATIONS);
}

/** Counts one uncached model generation against per-IP and global daily ceilings. */
export async function takeGeneration(store: LimitStore, mode: AiMode, clientId: string | undefined, now: Date = new Date()): Promise<boolean> {
	const day = utcDay(now);
	const id = clientId ?? "anonymous";
	const ipLimit = mode === "full" ? AI_DAILY_PER_IP : AI_DAILY_OVERVIEW_PER_IP;
	if (!(await store.take(`gen|${day}|${mode}|${id}`, ipLimit))) return false;
	return store.take(`gen|${day}|total`, AI_DAILY_TOTAL);
}
