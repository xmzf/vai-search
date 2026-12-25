/**
 * SearXNG backend on the VPS, reached through the Cloudflare Tunnel. It is the
 * one place that scrapes engines needing a browser-like TLS fingerprint
 * (DuckDuckGo, Brave, the Bing verticals, YouTube), which the Worker's own
 * fetch cannot provide, and it keeps those parsers maintained upstream. The
 * same gateway also fetches allow-listed pages for `GATEWAY_ENGINES`.
 *
 * API: https://docs.searxng.org/dev/search_api.html
 */
import { revealBraveLinks } from "./brave.ts";
import { fetchText } from "./fetch.ts";
import { decodeEntities, firstString, hostOf, normalizeDate, normalizeWhitespace, parseDuration, parseLooseDate, parseResolution, stripTags } from "./text.ts";
import type { EngineQuery, RawResult, ResultKind } from "./types.ts";

export interface SearxngConfig {
	/** Tunnel hostname, e.g. https://s-api.xmzf.space */
	url: string;
	/** Shared key checked by the VPS gateway. */
	key: string;
}

/** A picture the card can show; `src` is a size the image route can relay. */
export interface InfoboxImage {
	src: string;
	width: number;
	height: number;
}

/** Another thing readers of a card go on to look up. */
export interface InfoboxRelated {
	title: string;
	url?: string;
	/** One line on what it is. */
	description?: string;
	thumbnail?: string;
}

/** Summary box from the knowledge engines (Wikipedia, Wikidata...). */
export interface Infobox {
	id: string;
	title: string;
	/** One line under the title: what the thing is. */
	subtitle?: string;
	content: string;
	/** The lead picture, when there is one. */
	thumbnail?: string | null;
	/** The lead picture first, then other pictures of the subject. */
	images?: InfoboxImage[];
	url?: string | null;
	/** `url` turns the value into a link. */
	attributes?: { label: string; value: string; url?: string }[];
	related?: InfoboxRelated[];
}

export interface SearxngResponse {
	items: RawResult[];
	/** "Did you mean" spellings. */
	corrections: string[];
	/** Related searches. */
	suggestions: string[];
	infoboxes: Infobox[];
	/** Engine names that did not answer. */
	failed: string[];
}

/** One row as SearXNG reports it; engines fill in whichever fields they know. */
interface SxItem {
	[key: string]: unknown;
	url?: string;
	title?: string;
	content?: string;
	engine?: string;
	category?: string;
	template?: string;
	publishedDate?: string | null;
	thumbnail?: string;
	img_src?: string;
	thumbnail_src?: string;
	iframe_src?: string;
	length?: string | number;
	author?: string;
	authors?: string;
	metadata?: string;
	resolution?: string;
	source?: string;
	package_name?: string;
	maintainer?: string;
	homepage?: string;
	tags?: unknown;
	popularity?: number;
	license_name?: string;
	version?: string;
	journal?: string;
	publisher?: string;
	type?: string;
	doi?: string;
	pub_year?: string | number;
	score?: number;
}

interface SxBody {
	results?: SxItem[];
	unresponsive_engines?: unknown[];
	corrections?: unknown[];
	suggestions?: unknown[];
	infoboxes?: unknown[];
}

const MAX_ITEMS = 60;
const NAMED_SITE = /youtube/i;

export async function searchSearxng(
	config: SearxngConfig,
	engines: readonly string[],
	query: EngineQuery,
	signal?: AbortSignal,
	now = Date.now(),
): Promise<SearxngResponse> {
	const base = config.url.replace(/\/+$/, "");
	const params = new URLSearchParams({
		q: query.query,
		format: "json",
		engines: engines.join(","),
		language: query.language === "auto" ? "all" : query.language,
		safesearch: String(query.safeSearch),
		pageno: String(Math.max(1, query.page)),
	});
	if (query.timeRange) params.set("time_range", query.timeRange);

	const response = await fetchText(`${base}/search?${params}`, {
		headers: {
			accept: "application/json",
			"x-vai-key": config.key,
			// SearXNG picks result language from this when no explicit language matches.
			"accept-language": query.language === "auto" ? "en-US,en;q=0.9" : `${query.language},${query.language.slice(0, 2)};q=0.9,en;q=0.5`,
		},
		timeoutMs: 10_000,
		signal,
	});

	let body: SxBody;
	try {
		body = JSON.parse(response.text) as SxBody;
	} catch {
		throw new Error("SearXNG returned a non-JSON response");
	}

	const items: RawResult[] = [];
	for (const item of body.results ?? []) {
		if (items.length >= MAX_ITEMS) break;
		const result = toRaw(item, engines, now);
		if (result) items.push(result);
	}

	return {
		items: await revealBraveLinks(items, signal),
		corrections: (body.corrections ?? []).flatMap((value) => (typeof value === "string" ? [value] : [])),
		suggestions: (body.suggestions ?? []).flatMap((value) => (typeof value === "string" ? [value] : [])),
		infoboxes: (body.infoboxes ?? []).flatMap(toInfobox),
		failed: (body.unresponsive_engines ?? []).flatMap((entry) => {
			const engine = Array.isArray(entry) ? entry[0] : entry;
			return typeof engine === "string" ? [engine] : [];
		}),
	};
}

function kindOf(item: SxItem): ResultKind {
	const category = item.category ?? "";
	const template = item.template ?? "";
	const engine = item.engine ?? "";
	if (category === "images" || template === "images.html") return "image";
	if (category === "videos" || template === "videos.html") return "video";
	if (category === "news" || template === "news.html") return "news";
	if (category === "science" || template === "paper.html") return "paper";
	if (category === "it") {
		return template === "packages.html" || template === "repo.html" ? "code" : engine === "mdn" ? "reference" : "discussion";
	}
	if (/wikipedia|wikidata/i.test(engine)) return "reference";
	return "web";
}

/** A list of tags, whatever shape the engine used. */
function tagList(value: unknown): string | undefined {
	const list = Array.isArray(value) ? value.filter((tag): tag is string => typeof tag === "string" && tag.trim() !== "") : [];
	return list.length > 0 ? list.join(", ") : undefined;
}

function toRaw(item: SxItem, engines: readonly string[], now: number): RawResult | null {
	if (typeof item.url !== "string" || !/^https?:\/\//i.test(item.url)) return null;
	const template = item.template ?? "";
	const engine = item.engine ?? "";
	const kind = kindOf(item);
	// Some engines mark the matching words with tags; rows are always plain text.
	let title = typeof item.title === "string" ? stripTags(item.title) : "";
	const html = typeof item.content === "string" ? item.content : "";
	// arXiv reports plain http links; the site is https and mixed schemes look wrong on an https page.
	const url = item.url.replace(/^http:\/\/(arxiv\.org\/)/i, "https://$1");

	const result: RawResult = { kind, title, url, snippet: stripTags(html), publishedAt: normalizeDate(item.publishedDate), engine: engine || engines[0] || "searxng" };
	const meta: Record<string, string | number> = {};

	if (kind === "image") {
		result.media = firstString(item.img_src);
		result.thumbnail = firstString(item.thumbnail_src, item.thumbnail);
		const size = parseResolution(item.resolution);
		if (size) {
			result.width = size.width;
			result.height = size.height;
		}
		result.source = firstString(item.source) ?? hostOf(url);
		// Bing glues the site onto the title: "… Cat Images - Pixabay pixabay.com".
		const site = result.source;
		if (site && title.toLowerCase().endsWith(site.toLowerCase())) {
			title = title.slice(0, -site.length).replace(/\s*[-–—]\s*\S+\s*$/, "").trim();
			result.title = title || site;
		}
	} else if (kind === "video") {
		result.thumbnail = firstString(item.thumbnail);
		result.media = firstString(item.iframe_src);
		result.duration = parseDuration(item.length);
		result.author = firstString(item.author);
		result.source = NAMED_SITE.test(engine) ? "YouTube" : null;
		if (engine === "bing videos") {
			// Bing packs "733.3K views - May 21, 2024 - YouTube - BekBrace" into the content.
			const parts = html.split(" - ").map((part) => part.trim());
			result.author = firstString(parts.at(-1)) ?? result.author;
			result.source = firstString(parts.at(-2)) ?? result.source;
			result.publishedAt ??= parts.map((part) => parseLooseDate(part, now)).find((date): date is string => date !== null) ?? null;
			const views = /([\d.]+)\s*([km]?)\s*views?\b/i.exec(html);
			if (views) meta.views = Math.round(Number.parseFloat(views[1] ?? "") * ({ k: 1e3, m: 1e6 }[views[2]!.toLowerCase()] ?? 1));
			result.snippet = "";
		}
	} else if (kind === "news") {
		// Bing packs "2 days ago | Ars Technica", or "12/19/2026 | I Programmer", into metadata.
		const [when, who] = (firstString(item.metadata) ?? "").split("|").map((part) => part.trim());
		if (who) result.source = who;
		result.publishedAt ??= parseLooseDate(when, now) ?? parseLooseDate(html, now);
		result.source ??= hostOf(url);
		result.thumbnail = firstString(item.thumbnail);
	} else if (kind === "paper") {
		result.author = firstString(item.authors);
		for (const field of ["journal", "publisher", "doi"] as const) {
			const value = firstString(item[field]);
			if (value) meta[field] = value;
		}
		const year = typeof item.pub_year === "string" || typeof item.pub_year === "number" ? String(item.pub_year) : result.publishedAt?.slice(0, 4);
		if (year) meta.year = year;
		const tags = tagList(item.tags);
		if (tags) meta.tags = tags;
	} else if (kind === "code" && template === "packages.html") {
		const name = firstString(item.package_name);
		if (name) meta.name = name;
		// "Rust / A runtime for writing reliable applications": language, then description.
		const [language, ...description] = result.snippet.split(" / ").map((part) => part.trim());
		if (description.length > 0) {
			meta.language = language ?? "";
			result.snippet = description.join(" / ");
		}
		if (typeof item.popularity === "number") meta.stars = item.popularity;
		const license = firstString(item.license_name);
		if (license) meta.license = license;
		const version = firstString(item.version);
		if (version) meta.version = version;
		if (result.publishedAt) meta.updated = result.publishedAt.slice(0, 10);
		const tags = tagList(item.tags);
		if (tags) meta.tags = tags;
		result.author = firstString(item.maintainer);
		const homepage = firstString(item.homepage);
		if (homepage && /^https?:\/\//i.test(homepage)) meta.homepage = homepage;
	} else if (kind === "discussion" && engine === "stackoverflow") {
		// "[rust, rust-tokio] tanmoy // is answered // score: 7"
		const match = /^\[(?<tags>[^\]]*)\]\s*(?<author>[^/]*?)\s*\/\/(?<state>[^/]*)(?:\/\/\s*score:\s*(?<score>\d+))?/i.exec(html);
		if (match?.groups) {
			const { tags, author, state, score } = match.groups;
			const list = tagList((tags ?? "").split(",").map((tag) => tag.trim()));
			if (list) meta.tags = list;
			if (author) result.author = author;
			if (state?.trim()) meta.state = state.trim();
			if (score) meta.votes = Number(score);
			result.snippet = "";
		}
	} else {
		result.thumbnail = firstString(item.thumbnail);
	}

	if (typeof item.score === "number" && Number.isFinite(item.score)) meta.engineScore = Math.round(item.score * 100) / 100;
	if (Object.keys(meta).length > 0) result.meta = meta;
	return result;
}

function toInfobox(value: unknown): Infobox[] {
	if (typeof value !== "object" || value === null) return [];
	const box = value as Record<string, unknown>;
	const title = firstString(box.infobox);
	const content = firstString(box.content, box.wt);
	if (!title || !content) return [];
	const urls = Array.isArray(box.urls) ? (box.urls as Record<string, unknown>[]) : [];
	const link = urls.map((entry) => firstString(entry.url)).find((url): url is string => Boolean(url));
	const attributes = Array.isArray(box.attributes)
		? (box.attributes as Record<string, unknown>[])
				.map((entry) => ({ label: firstString(entry.label) ?? "", value: String(entry.value ?? "") }))
				.filter((entry) => entry.label && entry.value)
		: undefined;
	return [
		{
			id: firstString(box.id) ?? title,
			title,
			content: normalizeWhitespace(decodeEntities(stripTags(content))),
			thumbnail: firstString(box.img_src),
			url: link,
			attributes: attributes && attributes.length > 0 ? attributes : undefined,
		},
	];
}
