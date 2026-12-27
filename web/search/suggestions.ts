// Longer searches still submit normally. The suggestions endpoint accepts up to 100 characters.
export function suggestionUrl(value: string, lang: string): string | undefined {
	const q = value.trim();
	if (!q || q.length > 100) return;
	return `/api/suggest?${new URLSearchParams({ q, lang })}`;
}

const DEBOUNCE_MS = 120;
const MAX_ENTRIES = 64;
const MAX_SUGGESTIONS = 8;
const cache = new Map<string, { list: string[]; expires: number }>();

function suggestionList(body: unknown): string[] | undefined {
	if (!body || typeof body !== "object" || !("suggestions" in body) || !Array.isArray(body.suggestions)) return;
	const list = new Set<string>();
	for (const entry of body.suggestions) {
		if (typeof entry !== "string") continue;
		const text = entry.trim();
		if (text && text.length <= 300) list.add(text);
		if (list.size === MAX_SUGGESTIONS) break;
	}
	return [...list];
}

/** Reuse recent results immediately. Cleanup cancels both the timer and any pending response. */
export function watchSuggestions(url: string, receive: (list: string[]) => void): (() => void) | undefined {
	const hit = cache.get(url);
	if (hit) {
		cache.delete(url);
		if (hit.expires > Date.now()) {
			cache.set(url, hit);
			receive(hit.list);
			return;
		}
	}

	const controller = new AbortController();
	const { signal } = controller;
	const timer = setTimeout(async () => {
		try {
			const response = await fetch(url, { signal });
			if (!response.ok || signal.aborted) return;
			const list = suggestionList(await response.json());
			if (!list || signal.aborted) return;

			cache.set(url, { list, expires: Date.now() + (list.length ? 300_000 : 60_000) });
			if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
			receive(list);
		} catch {
			// Offline, aborted or malformed responses must not block a regular search.
		}
	}, DEBOUNCE_MS);
	return () => {
		clearTimeout(timer);
		controller.abort();
	};
}
