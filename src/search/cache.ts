/**
 * Lane response cache: a small in-memory layer per isolate, then Cloudflare's
 * edge cache, so repeated and popular queries never reach the engines twice.
 * Identical requests that arrive together share one engine call.
 *
 * Both layers are best effort: a broken cache must never break a search, and
 * the engines stay within their rate limits either way.
 */
const MEMORY_LIMIT = 300;
// At most ~8 MiB of UTF-16 payload, even for image-heavy lanes with inline icons.
const MAX_CHARS = 4 * 1024 * 1024;
const MIN_TTL_SECONDS = 600;

const memory = new Map<string, { value: string; expires: number }>();
let storedChars = 0;

interface Flight<T> {
	controller: AbortController;
	promise: Promise<T>;
	waiters: number;
}
const inFlight = new Map<string, Flight<unknown>>();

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

function forget(key: string): void {
	const entry = memory.get(key);
	if (!entry) return;
	storedChars -= key.length + entry.value.length;
	memory.delete(key);
}

function memoryGet(key: string): string | null {
	const entry = memory.get(key);
	if (!entry) return null;
	if (entry.expires <= Date.now()) {
		forget(key);
		return null;
	}
	// Refresh recency, never the expiration time.
	memory.delete(key);
	memory.set(key, entry);
	return entry.value;
}

function memoryPut(key: string, value: string, ttlSeconds: number): void {
	forget(key);
	const chars = key.length + value.length;
	if (chars > MAX_CHARS || !Number.isFinite(ttlSeconds) || ttlSeconds <= 0) return;
	while (memory.size >= MEMORY_LIMIT || storedChars + chars > MAX_CHARS) {
		forget(memory.keys().next().value!);
	}
	memory.set(key, { value, expires: Date.now() + ttlSeconds * 1000 });
	storedChars += chars;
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
	storedChars = 0;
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
 * Share one operation. A disconnected reader stops waiting immediately, but
 * only the last reader to leave cancels the underlying request.
 */
export function once<T>(key: string, work: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
	if (signal?.aborted) return Promise.reject(signal.reason);
	let flight = inFlight.get(key) as Flight<T> | undefined;
	if (!flight) {
		const controller = new AbortController();
		const promise = Promise.resolve().then(() => {
			controller.signal.throwIfAborted();
			return work(controller.signal);
		}).finally(() => {
			// An abandoned operation may settle after its replacement started.
			if (inFlight.get(key) === flight) inFlight.delete(key);
		});
		flight = { controller, promise, waiters: 0 };
		inFlight.set(key, flight);
	}
	const shared = flight;
	shared.waiters++;
	if (!signal) return shared.promise;
	return new Promise<T>((resolve, reject) => {
		const leave = () => {
			if (--shared.waiters === 0) {
				if (inFlight.get(key) === shared) inFlight.delete(key);
				shared.controller.abort();
			}
			reject(signal.reason);
		};
		signal.addEventListener("abort", leave, { once: true });
		shared.promise.then(
			(value) => {
				signal.removeEventListener("abort", leave);
				resolve(value);
			},
			(error) => {
				signal.removeEventListener("abort", leave);
				reject(error);
			},
		);
	});
}
