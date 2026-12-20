/**
 * Yahoo! JAPAN Search: the one general-web engine here that answers a plain
 * request with direct links, ranked by a major index. It turns Cloudflare's
 * network away, so the VPS gateway fetches the page on the Worker's behalf
 * (see its allow-list) and this module only builds the request and parses.
 *
 * Page layout, checked 2026-12: one result is `<div class="sw-Card Algo">`.
 * Its title link has class `sw-Card__titleInner`; the site name is
 * `sw-Cite__textSiteName`; the summary is `sw-Card__summary`, led by an
 * optional `YYYY/MM/DD`; the favicon is an inline PNG. `vd=d|w|m|y` limits
 * the time, and pages of ten start at `b=11`, `b=21`, ...
 */
import { fetchText } from "./fetch.ts";
import type { SearxngConfig } from "./searxng.ts";
import { decodeEntities, hostOf, normalizeDate, normalizeWhitespace, stripTags, truncate } from "./text.ts";
import type { EngineQuery, RawResult, TimeRange } from "./types.ts";

const PAGE_SIZE = 10;
const MAX_ICON_LENGTH = 4000;
const CARD = 'class="sw-Card Algo';
/** A card is a few kilobytes; this only bounds a malformed page. */
const CARD_SCAN = 40_000;

const TIME: Record<TimeRange, string> = { day: "d", week: "w", month: "m", year: "y" };

/** The page on Yahoo! JAPAN for this query. */
export function yahooUrl(query: EngineQuery): string {
	const params = new URLSearchParams({ p: query.query, ei: "UTF-8" });
	if (query.page > 1) params.set("b", String((query.page - 1) * PAGE_SIZE + 1));
	if (query.timeRange) params.set("vd", TIME[query.timeRange]);
	return `https://search.yahoo.co.jp/search?${params}`;
}

export async function searchYahoo(gateway: SearxngConfig, query: EngineQuery, signal?: AbortSignal): Promise<RawResult[]> {
	const base = gateway.url.replace(/\/+$/, "");
	const page = await fetchText(`${base}/relay?url=${encodeURIComponent(yahooUrl(query))}`, {
		headers: { "x-vai-key": gateway.key, "accept-language": acceptLanguage(query.language) },
		timeoutMs: 12_000,
		signal,
	});
	return parseYahoo(page.text, query.maxResults);
}

function acceptLanguage(language: string): string {
	if (language === "auto" || language === "en") return "en-US,en;q=0.9";
	return `${language},${language.slice(0, 2)};q=0.9,en;q=0.6`;
}

// Attribute order in a tag is not fixed, so each pattern asserts every attribute it needs.
const TITLE = /<a\s(?=[^>]*\bhref="([^"]+)")(?=[^>]*class="[^"]*\bsw-Card__titleInner\b)[^>]*>/;
const TITLE_TEXT = /<h3[^>]*class="[^"]*\bsw-Card__titleMain\b[^"]*"[^>]*>([\s\S]*?)<\/h3>/;
const SITE = /<span[^>]*class="[^"]*\bsw-Cite__textSiteName\b[^"]*"[^>]*>([\s\S]*?)<\/span>/;
const SUMMARY = /<p[^>]*class="[^"]*\bsw-Card__summary\b[^"]*"[^>]*>([\s\S]*?)<\/p>/;
const DATE = /<span[^>]*class="[^"]*\butil-Text--sub\b[^"]*"[^>]*>\s*(\d{4})\/(\d{1,2})\/(\d{1,2})\s*<\/span>/;
const DELIMITER = /<span[^>]*class="[^"]*\butil-Delimiter\b[^"]*"[^>]*>[\s\S]*?<\/span>/;
const ICON = /<img[^>]*\ssrc="(data:image\/(?:png|jpeg|webp|gif|x-icon);base64,[A-Za-z0-9+/=]{1,3000})"/;

function text(html: string | undefined): string {
	return html ? normalizeWhitespace(decodeEntities(stripTags(html))) : "";
}

/** The results of one results page, in page order. */
export function parseYahoo(html: string, limit: number): RawResult[] {
	const items: RawResult[] = [];
	let at = html.indexOf(CARD);
	while (at !== -1 && items.length < limit) {
		const next = html.indexOf(CARD, at + CARD.length);
		const card = html.slice(at, next === -1 ? at + CARD_SCAN : next);
		const item = toResult(card);
		if (item) items.push(item);
		at = next;
	}
	return items;
}

function toResult(card: string): RawResult | null {
	const url = TITLE.exec(card)?.[1];
	if (!url || !/^https?:\/\//i.test(url)) return null;
	const summaryHtml = SUMMARY.exec(card)?.[1] ?? "";
	const date = DATE.exec(summaryHtml);
	const publishedAt = date ? normalizeDate(date.slice(1, 4).map((part, i) => (i > 0 ? part.padStart(2, "0") : part)).join("-")) : null;
	const snippet = text(summaryHtml.replace(DATE, "").replace(DELIMITER, "")).replace(/^\s*-\s*/, "");
	const icon = ICON.exec(card)?.[1];
	return {
		kind: "web",
		engine: "yahoo",
		title: text(TITLE_TEXT.exec(card)?.[1]) || hostOf(decodeEntities(url)),
		url: decodeEntities(url),
		snippet: truncate(snippet, 400),
		publishedAt,
		source: text(SITE.exec(card)?.[1]) || null,
		...(icon && icon.length <= MAX_ICON_LENGTH ? { icon } : {}),
	};
}
