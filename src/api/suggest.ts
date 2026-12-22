/**
 * GET /api/suggest?q=…: completions for the search box.
 *
 * Google's suggest endpoint answers first: it is the best at Chinese and it
 * costs the shared VPS nothing. The VPS answers when Google does not.
 */
import { env } from "cloudflare:workers";
import { once, type LaneCache } from "../search/cache.ts";
import { BROWSER_UA, fetchJson } from "../search/fetch.ts";
import { queryLanguage } from "../search/language.ts";
import { json, languageTag, limitAuxiliary, requestSite, searxngConfig } from "./http.ts";

const MAX_LENGTH = 100;
const MAX_SUGGESTIONS = 8;
/** Suggestions change slowly, and every keystroke would otherwise be a request. */
const TTL_SECONDS = 6 * 3600;

/** `["query", ["suggestion", …]]`, as Google's and SearXNG's endpoints answer; a bare list also passes. */
function suggestionsOf(data: unknown): string[] {
	if (!Array.isArray(data)) return [];
	const list = Array.isArray(data[1]) ? data[1] : data;
	const seen = new Set<string>();
	const suggestions: string[] = [];
	for (const entry of list) {
		if (typeof entry !== "string") continue;
		const text = entry.trim();
		if (text.length === 0 || text.length > MAX_LENGTH || seen.has(text)) continue;
		seen.add(text);
		suggestions.push(text);
		if (suggestions.length >= MAX_SUGGESTIONS) break;
	}
	return suggestions;
}

async function fromGoogle(query: string, language: string, signal: AbortSignal): Promise<string[]> {
	const url = new URL("https://suggestqueries.google.com/complete/search");
	url.searchParams.set("client", "firefox");
	url.searchParams.set("ie", "utf-8");
	url.searchParams.set("oe", "utf-8");
	url.searchParams.set("hl", language);
	url.searchParams.set("q", query);
	return suggestionsOf(await fetchJson(url.href, { signal, headers: { "user-agent": BROWSER_UA } }));
}

async function fromSearxng(query: string, language: string, signal: AbortSignal): Promise<string[]> {
	const config = searxngConfig(env);
	if (!config) return [];
	const url = new URL("/autocompleter", config.url);
	url.searchParams.set("q", query);
	return suggestionsOf(await fetchJson(url.href, { signal, headers: { "x-vai-key": config.key, "accept-language": language } }));
}

export async function handleSuggest(request: Request, url: URL, cache: LaneCache): Promise<Response> {
	// A suggestion list is harmless to read, so only other sites are turned away.
	if (request.method !== "GET" && request.method !== "HEAD") return json(405, { error: "method_not_allowed" });
	if (requestSite(request) === "cross-site") return json(403, { error: "forbidden" });

	const query = (url.searchParams.get("q") ?? "").trim().slice(0, MAX_LENGTH);
	if (query.length === 0) return json(200, { q: "", suggestions: [] });

	const language = languageTag(url.searchParams.get("lang")) ?? queryLanguage(query).tag;
	const key = `suggest|${language}|${query.toLowerCase()}`;
	const cached = await cache.get(key);
	if (cached) {
		try {
			return json(200, JSON.parse(cached), { "cache-control": `public, max-age=${TTL_SECONDS}` });
		} catch {
			// A corrupt entry is a miss.
		}
	}

	const limited = await limitAuxiliary(request, env.AUX_RATE_LIMIT, "suggest");
	if (limited) return limited;

	// Not tied to this request: callers that arrive meanwhile share the work,
	// and a finished lookup fills the cache even if its first asker left.
	const signal = AbortSignal.timeout(4_000);
	const suggestions = await once(key, async () => {
		for (const source of [fromGoogle, fromSearxng]) {
			try {
				const list = await source(query, language, signal);
				if (list.length > 0) return list;
			} catch (error) {
				if (signal.aborted) throw error;
				// The next source gets its chance.
			}
		}
		return [];
	});
	const body = JSON.stringify({ q: query, suggestions });
	if (suggestions.length > 0) await cache.put(key, body, TTL_SECONDS);
	return json(200, JSON.parse(body), { "cache-control": `public, max-age=${suggestions.length > 0 ? TTL_SECONDS : 60}` });
}
