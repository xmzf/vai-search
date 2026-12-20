/**
 * Lane response cache: a small in-memory layer per isolate, then Cloudflare's
 * edge cache, so repeated and popular queries never reach the engines twice.
 * Identical requests that arrive together share one engine call.
 *
 * Both layers are best effort: a broken cache must never break a search, and
 * the engines stay within their rate limits either way.
 */
const MEMORY_LIMIT = 300;
const MIN_TTL_SECONDS = 600;

const memory = new Map<string, { value: string; expires: number }>();
const inFlight = new Map<string, Promise<unknown>>();

export interface LaneCache {
	get(key: string): Promise<string | null>;
	put(key: string, value: string, ttlSeconds: number): Promise<void>;
}

/** Stable, allocation-free hash for cache keys (FNV-1a). */
export function hashKey(key: string): string {
	let hash = 0x811c9dc5;
	for (let i = 0; i < key.length; i += 1) {
		hash ^= key.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return (hash >>> 0).toString(36).padStart(7, "0") + key.length.toString(36);
}

function memoryGet(key: string): string | null {
	const entry = memory.get(key);
	if (!entry) return null;
	if (entry.expires <= Date.now()) {
		memory.delete(key);
		return null;
	}
	return entry.value;
}

function memoryPut(key: string, value: string, ttlSeconds: number): void {
	if (memory.size >= MEMORY_LIMIT) {
		// Map iterates in insertion order: drop the oldest entries.
		for (const oldest of memory.keys()) {
			memory.delete(oldest);
			if (memory.size < MEMORY_LIMIT) break;
		}
	}
	memory.set(key, { value, expires: Date.now() + ttlSeconds * 1000 });
}

/** The part of a Workers KV namespace used here, shared across every colo. */
export interface KvStore {
	get(key: string, type: "text"): Promise<string | null>;
	put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

/**
 * Memory, then Workers KV: unlike the edge cache, KV is the same from every
 * colo, so an AI answer written in one place is read everywhere.
 */
export function kvLaneCache(kv: KvStore): LaneCache {
	return {
		get: async (key) => {
			const hit = memoryGet(key);
			if (hit) return hit;
			try {
				const value = await kv.get(key, "text");
				if (value) {
					memoryPut(key, value, 60);
					return value;
				}
			} catch {
				// A broken cache must never break a request.
			}
			return null;
		},
		put: async (key, value, ttlSeconds) => {
			const ttl = Math.max(60, Math.floor(ttlSeconds));
			memoryPut(key, value, ttl);
			try {
				await kv.put(key, value, { expirationTtl: ttl });
			} catch {
				// Same here.
			}
		},
	};
}

/** In-memory only; used by tests and whenever no edge cache is available. */
export function memoryLaneCache(): LaneCache {
	return {
		get: async (key) => memoryGet(key),
		put: async (key, value, ttlSeconds) => memoryPut(key, value, ttlSeconds),
	};
}

/** Empties the in-memory layer and forgets the work in flight. */
export function clearMemoryCache(): void {
	memory.clear();
	inFlight.clear();
}

/**
 * Memory, then the edge cache. `edge` is `caches.default` in a Worker and
 * undefined everywhere else.
 */
export function laneCache(edge?: Cache): LaneCache {
	const base = memoryLaneCache();
	if (!edge) return base;
	return {
		get: async (key) => {
			const hit = await base.get(key);
			if (hit) return hit;
			try {
				const cached = await edge.match(new Request(cacheUrl(key)));
				const text = await cached?.text();
				if (text) {
					memoryPut(key, text, 60);
					return text;
				}
			} catch {
				// A broken cache must never break a search.
			}
			return null;
		},
		put: async (key, value, ttlSeconds) => {
			const ttl = Math.max(MIN_TTL_SECONDS, ttlSeconds);
			memoryPut(key, value, ttl);
			try {
				await edge.put(
					new Request(cacheUrl(key)),
					new Response(value, {
						headers: { "content-type": "application/json; charset=utf-8", "cache-control": `public, max-age=${ttl}` },
					}),
				);
			} catch {
				// Same here.
			}
		},
	};
}

function cacheUrl(key: string): string {
	return `https://lane.vai.search/cache/${hashKey(key)}`;
}

/**
 * Runs `work` once per key at a time: callers that arrive while it runs get
 * the same promise instead of starting a second engine call.
 */
export function once<T>(key: string, work: () => Promise<T>): Promise<T> {
	const running = inFlight.get(key) as Promise<T> | undefined;
	if (running) return running;
	const started = work().finally(() => inFlight.delete(key));
	inFlight.set(key, started);
	return started;
}
