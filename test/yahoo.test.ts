import assert from "node:assert/strict";
import { test } from "node:test";
import { mockFetch } from "./helpers.ts";
import { yahooUrl, parseYahoo, searchYahoo } from "../src/search/yahoo.ts";
import type { EngineQuery } from "../src/search/types.ts";

const QUERY: EngineQuery = { query: "cloudflare workers", language: "en", page: 1, maxResults: 10, safeSearch: 0 };

/** One result card, laid out as Yahoo! JAPAN lays its out. */
function card(options: { url: string; title: string; site: string; date?: string; summary: string; icon?: string }) {
	return (
		'<div class="sw-Card Algo"><section>' +
		'<div class="sw-Card__section sw-Card__section--header"><div class="sw-Card__headerSpace"><div class="sw-Card__title">' +
		`<a href="${options.url}" class="sw-Card__titleInner" data-a11y-main-content="1"><br/>` +
		`<h3 class="sw-Card__titleMain sw-Card__titleMain--clamp"><span>${options.title}</span></h3>` +
		'<div class="sw-Cite Algo__cite"><span class="sw-Cite__favicon">' +
		(options.icon ? `<img src="${options.icon}" width="16" height="16" alt=""/>` : "") +
		'</span><div class="sw-Cite__text">' +
		`<span class="sw-Cite__textSiteName util-Clamps--1">${options.site}</span>` +
		'<div class="sw-Cite__textUrl"><cite class="sw-Breadcrumbs"><ol class="sw-Breadcrumbs__orderedList">' +
		`<li class="sw-Breadcrumbs__item">${options.url}</li></ol></cite></div></div></div></a>` +
		'</div></div></div><div class="sw-Card__section"><div class="sw-Card__space"><div class="sw-Card__floatContainer">' +
		`<p class="sw-Card__summary"> ${
			options.date ? `<span class="util-Text--sub">${options.date}</span> <span class="util-Delimiter">-</span>` : ""
		}${options.summary}</p></div>` +
		'<ul class="Algo__oslLinksList"><li class="Algo__oslLinksListItem"><a href="#x">Site link</a></li></ul>' +
		"</div></div></section></div>"
	);
}

const ICON = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==";
const PAGE =
	"<html><head><style>.sw-Card Algo{color:#444}</style></head><body>" +
	'<div class="sw-Card AnswerAiNavigation">ignored</div>' +
	card({
		url: "https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/",
		title: "<b>Rate</b> Limiting &middot; Cloudflare Workers docs",
		site: "Cloudflare Developer Docs",
		date: "2026/11/12",
		summary: "The <b>Rate Limiting</b> API lets you define limits in your <b>Worker</b>.",
		icon: ICON,
	}) +
	card({ url: "https://example.test/no-date", title: "No date here", site: "Example", summary: "A summary without a date." }) +
	card({ url: "javascript:alert(1)", title: "Not a link", site: "Bad", summary: "Ignored." }) +
	"</body></html>";

test("parseYahoo reads title, link, site, date, summary and icon out of result cards", () => {
	const items = parseYahoo(PAGE, 10);
	assert.equal(items.length, 2);
	assert.deepEqual(items[0], {
		kind: "web",
		engine: "yahoo",
		title: "Rate Limiting · Cloudflare Workers docs",
		url: "https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/",
		snippet: "The Rate Limiting API lets you define limits in your Worker.",
		publishedAt: "2026-11-12",
		source: "Cloudflare Developer Docs",
		icon: ICON,
	});
	assert.equal(items[1]?.publishedAt, null);
	assert.equal(items[1]?.icon, undefined);
	assert.equal(items[1]?.snippet, "A summary without a date.");
});

test("parseYahoo honours the limit and survives a page without results", () => {
	assert.equal(parseYahoo(PAGE, 1).length, 1);
	assert.deepEqual(parseYahoo("<html>nothing here</html>", 10), []);
});

test("yahooUrl encodes the query, pages of ten and the time window", () => {
	assert.equal(yahooUrl(QUERY), "https://search.yahoo.co.jp/search?p=cloudflare+workers&ei=UTF-8");
	assert.equal(yahooUrl({ ...QUERY, page: 3 }), "https://search.yahoo.co.jp/search?p=cloudflare+workers&ei=UTF-8&b=21");
	assert.equal(yahooUrl({ ...QUERY, timeRange: "week" }), "https://search.yahoo.co.jp/search?p=cloudflare+workers&ei=UTF-8&vd=w");
});

test("searchYahoo asks the gateway's relay for the page, with the key", async (t) => {
	const calls = mockFetch(t, () => new Response(PAGE, { headers: { "content-type": "text/html; charset=utf-8" } }));
	const items = await searchYahoo({ url: "https://gw.test/", key: "secret-key" }, { ...QUERY, language: "zh-CN" });
	assert.equal(calls.length, 1);
	assert.equal(calls[0]?.url.origin, "https://gw.test");
	assert.equal(calls[0]?.url.pathname, "/relay");
	assert.equal(calls[0]?.url.searchParams.get("url"), yahooUrl(QUERY));
	assert.equal(calls[0]?.headers["x-vai-key"], "secret-key");
	assert.equal(calls[0]?.headers["accept-language"], "zh-CN,zh;q=0.9,en;q=0.6");
	assert.equal(items.length, 2);
});

test("searchYahoo turns a refusal from the site into a typed failure", async (t) => {
	mockFetch(t, () => new Response("notice", { status: 403 }));
	await assert.rejects(searchYahoo({ url: "https://gw.test", key: "secret-key" }, QUERY), (error: unknown) => {
		assert.ok(error instanceof Error);
		return (error as { reason?: string }).reason === "blocked";
	});
});
