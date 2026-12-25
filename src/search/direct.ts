/**
 * Engines whose pages the Worker parses itself. Most answer a plain request
 * from Cloudflare's network without a key; the rest are fetched by the VPS
 * gateway (`GATEWAY_ENGINES`) and only parsed here. Whatever needs a
 * browser-like client goes through SearXNG on the VPS instead.
 */
import { fetchJson, statusError } from "./fetch.ts";
import { hostOf, normalizeDate, normalizeWhitespace, stripTags, truncate } from "./text.ts";
import { engineError } from "./types.ts";
import { simplifiedChinese } from "./script.ts";
import type { DirectEngineId } from "./sources.ts";
import type { EngineQuery, RawResult } from "./types.ts";
import { searchYahoo } from "./yahoo.ts";
import type { SearxngConfig } from "./searxng.ts";

const WIKIPEDIA_LIMIT = 1500;

async function wikipedia(query: EngineQuery, signal?: AbortSignal): Promise<RawResult[]> {
	const language = query.language === "auto" ? "en" : query.language;
	const wiki = language.slice(0, 2);
	// Mainland readers write simplified characters; Wikipedia converts its mixed script when asked.
	const simplified = simplifiedChinese(language);
	const params = new URLSearchParams({
		action: "query",
		format: "json",
		formatversion: "2",
		redirects: "1",
		generator: "search",
		gsrsearch: query.query,
		gsrnamespace: "0",
		gsrlimit: String(query.maxResults),
		gsroffset: String((Math.max(1, query.page) - 1) * query.maxResults),
		gsrwhat: "text",
		// The lead sentences make a better snippet than the match fragment.
		prop: "extracts|pageimages|info",
		exintro: "1",
		explaintext: "1",
		exsentences: "3",
		exlimit: "max",
		piprop: "thumbnail",
		pithumbsize: "320",
		pilimit: "max",
		inprop: "url",
		origin: "*",
		...(simplified ? { variant: "zh-cn" } : {}),
	});
	const body = await fetchJson<WikipediaResponse>(`https://${wiki}.wikipedia.org/w/api.php?${params}`, {
		headers: { "accept-language": `${language},${wiki};q=0.9` },
		signal,
	});
	// A search the API refused is reported inside a successful response; taken for an answer,
	// it would look like an encyclopedia with nothing to say.
	if (body.error) throw engineError("invalid", `Wikipedia did not run the search (${body.error.code ?? "error"})`);
	const pages = [...(body.query?.pages ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
	return pages.flatMap((page) => {
		const url = page.fullurl ?? page.canonicalurl;
		if (!url || !page.title) return [];
		return [
			{
				kind: "reference",
				engine: "wikipedia",
				title: page.title,
				url,
				snippet: truncate(normalizeWhitespace(page.extract ?? ""), WIKIPEDIA_LIMIT),
				publishedAt: null,
				source: `Wikipedia (${wiki})`,
				thumbnail: page.thumbnail?.source ?? null,
			} satisfies RawResult,
		];
	});
}

interface WikipediaResponse {
	query?: { pages?: WikipediaPage[] };
	error?: { code?: string };
}

interface WikipediaPage {
	pageid: number;
	title: string;
	index?: number;
	fullurl?: string;
	canonicalurl?: string;
	extract?: string;
	thumbnail?: { source?: string };
}

async function hackernews(query: EngineQuery, signal?: AbortSignal): Promise<RawResult[]> {
	const since = query.timeRange ? Math.floor(Date.now() / 1000) - timeRangeSeconds(query.timeRange) : undefined;
	const params = new URLSearchParams({
		query: query.query,
		tags: "story",
		hitsPerPage: String(query.maxResults),
		page: String(Math.max(0, query.page - 1)),
		// Do not loosen the query with fuzzy matching; ranking happens here.
		typoTolerance: "min",
		attributesToRetrieve: JSON.stringify(["objectID", "title", "url", "points", "num_comments", "created_at", "story_text", "author"]),
		...(since ? { numericFilters: `created_at_i>${since}` } : {}),
	});
	const body = await fetchJson<HnResponse>(`https://hn.algolia.com/api/v1/search?${params}`, { signal });
	return (body.hits ?? []).flatMap((hit) => {
		const id = hit.objectID;
		if (!id || !hit.title) return [];
		const url = typeof hit.url === "string" && hit.url ? hit.url : `https://news.ycombinator.com/item?id=${id}`;
		const snippet =
			typeof hit.story_text === "string" && hit.story_text ? truncate(stripTags(hit.story_text), 400) : `Hacker News discussion on ${hostOf(url)}`;
		return [
			{
				kind: "discussion",
				engine: "hackernews",
				title: hit.title,
				url,
				snippet,
				publishedAt: normalizeDate(hit.created_at),
				source: "Hacker News",
				author: typeof hit.author === "string" ? hit.author : null,
				meta: {
					...(typeof hit.points === "number" ? { points: hit.points } : {}),
					...(typeof hit.num_comments === "number" ? { comments: hit.num_comments } : {}),
				},
			} satisfies RawResult,
		];
	});
}

interface HnResponse {
	hits?: {
		objectID?: string;
		title?: string;
		url?: string | null;
		points?: number;
		num_comments?: number;
		created_at?: string;
		story_text?: string | null;
		author?: string;
	}[];
}

function timeRangeSeconds(range: NonNullable<EngineQuery["timeRange"]>): number {
	const day = 24 * 60 * 60;
	return { day, week: 7 * day, month: 30 * day, year: 365 * day }[range];
}

async function npm(query: EngineQuery, signal?: AbortSignal): Promise<RawResult[]> {
	const params = new URLSearchParams({
		text: query.query,
		size: String(query.maxResults),
		from: String((Math.max(1, query.page) - 1) * query.maxResults),
	});
	const body = await fetchJson<NpmResponse>(`https://registry.npmjs.org/-/v1/search?${params}`, { signal });
	return (body.objects ?? []).flatMap(({ package: pkg, downloads }) => {
		if (!pkg?.name) return [];
		return [
			{
				kind: "code",
				engine: "npm",
				title: pkg.name,
				url: `https://www.npmjs.com/package/${pkg.name}`,
				snippet: pkg.description ?? "",
				publishedAt: normalizeDate(pkg.date),
				source: "npm",
				meta: {
					...(pkg.version ? { version: pkg.version } : {}),
					...(typeof downloads?.monthly === "number" ? { downloads: downloads.monthly } : {}),
					...(pkg.links?.repository ? { repository: pkg.links.repository } : {}),
				},
			} satisfies RawResult,
		];
	});
}

interface NpmResponse {
	objects?: {
		package?: {
			name?: string;
			version?: string;
			description?: string;
			date?: string;
			links?: { repository?: string; homepage?: string };
		};
		downloads?: { monthly?: number; weekly?: number };
	}[];
}

type DirectEngine = (query: EngineQuery, signal?: AbortSignal, gateway?: SearxngConfig) => Promise<RawResult[]>;

const ENGINES: Record<DirectEngineId, DirectEngine> = {
	yahoo: (query, signal, gateway) => {
		if (!gateway) throw statusError(503, "gateway");
		return searchYahoo(gateway, query, signal);
	},
	wikipedia,
	hackernews,
	npm,
};

/** Runs one direct engine; errors carry a `reason` so the UI can explain them. */
export async function searchDirect(id: DirectEngineId, query: EngineQuery, signal?: AbortSignal, gateway?: SearxngConfig): Promise<RawResult[]> {
	try {
		return await ENGINES[id](query, signal, gateway);
	} catch (error) {
		// JSON errors from fetchJson already are EngineErrors; anything else is the engine changing shape.
		if (error instanceof Error && "reason" in error) throw error;
		if (signal?.aborted) throw error;
		throw statusError(502, `direct:${id}`);
	}
}
