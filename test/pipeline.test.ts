import assert from "node:assert/strict";
import { test } from "node:test";
import { askStream, runSearch, type PipelineDeps, type SearchEvent, type SearchInput } from "../src/pipeline.ts";
import { HeuristicJudge } from "../src/judge/heuristic.ts";
import { clearMemoryCache, memoryLaneCache } from "../src/search/cache.ts";
import { DEFAULT_SOURCE_IDS, SOURCES, TAB_IDS, sourceAvailable, sourceById, sourcesOf } from "../src/search/sources.ts";
import { mockFetch, type Call, type Responder } from "./helpers.ts";
import { beforeEach } from "node:test";

const NOW = new Date("2026-12-20T12:00:00Z");
const GATEWAY = { url: "https://gw.test", key: "secret-key" };
const QUERY = "rate limits in cloudflare workers";

// The in-memory layer is shared by every cache, as one Worker isolate shares it.
beforeEach(() => clearMemoryCache());

type SxRow = Record<string, unknown>;
const ON_TOPIC: SxRow = {
	url: "https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/",
	title: "Rate Limiting · Cloudflare Workers docs",
	content: "The Rate Limiting API lets you define rate limits in your Worker",
	engine: "duckduckgo",
};
const OFF_TOPIC: SxRow = { url: "https://example.test/recipes", title: "Recipes for dinner", content: "Slow cooked meals", engine: "duckduckgo" };

/** What the VPS answers for each engine name; an engine left out is reported as not answering. */
function backend(engines: Record<string, SxRow[]> = {}): Responder {
	const table: Record<string, SxRow[]> = {
		duckduckgo: [ON_TOPIC, OFF_TOPIC],
		brave: [{ ...ON_TOPIC, engine: "brave" }],
		"bing images": [{ url: "https://example.test/cat", title: "A cat", engine: "bing images", category: "images", template: "images.html", img_src: "https://img.test/cat.jpg" }],
		...engines,
	};
	return (url) => {
		if (url.hostname === "gw.test" && url.pathname === "/search") {
			const engine = url.searchParams.get("engines") ?? "";
			const rows = table[engine];
			// An engine that is left out, or answers with nothing, is reported as not answering.
			return Response.json({ results: rows ?? [], unresponsive_engines: rows?.length ? [] : [[engine, "Suspended: access denied"]] });
		}
		if (url.hostname === "gw.test" && url.pathname === "/relay") {
			return new Response(
				`<html><div class="sw-Card Algo"><section><a href="${String(ON_TOPIC.url)}" class="sw-Card__titleInner">` +
					'<h3 class="sw-Card__titleMain"><span>Rate Limiting · Cloudflare Workers docs</span></h3>' +
					'<span class="sw-Cite__textSiteName">Cloudflare Developer Docs</span></a>' +
					'<p class="sw-Card__summary"> <span class="util-Text--sub">2026/11/12</span> <span class="util-Delimiter">-</span>The Rate Limiting API lets you define rate limits.</p>' +
					"</section></div></html>",
				{ headers: { "content-type": "text/html; charset=utf-8" } },
			);
		}
		if (url.hostname === "en.wikipedia.org") {
			return Response.json({
				query: {
					pages: [
						{
							pageid: 1,
							index: 1,
							title: "Albert Einstein",
							fullurl: "https://en.wikipedia.org/wiki/Albert_Einstein",
							extract: "Albert Einstein was a theoretical physicist who is widely held to be one of the greatest and most influential scientists of all time.",
						},
					],
				},
			});
		}
		if (url.hostname === "hn.algolia.com") return Response.json({ hits: [] });
		if (url.hostname === "registry.npmjs.org") return Response.json({ objects: [] });
		return new Response(`unexpected request: ${url.href}`, { status: 500 });
	};
}

function deps(overrides: Partial<PipelineDeps> = {}): PipelineDeps {
	return { judge: new HeuristicJudge(), searxng: GATEWAY, cache: memoryLaneCache(), now: () => NOW, ...overrides };
}

const to = (calls: Call[], path: string) => calls.filter((call) => call.url.pathname === path);

test("a plain request searches the open web, one engine per request", async (t) => {
	const calls = mockFetch(t, backend());
	const out = await runSearch(deps(), { request: QUERY, language: "en" });

	assert.deepEqual(out.sources, ["yahoo", "duckduckgo", "brave"]);
	assert.deepEqual(
		to(calls, "/search")
			.map((call) => call.url.searchParams.get("engines"))
			.sort(),
		["brave", "duckduckgo"],
	);
	assert.ok(to(calls, "/search").every((call) => call.headers["x-vai-key"] === "secret-key"));
	assert.equal(to(calls, "/relay").length, 1);
	assert.equal(out.vertical, "all");
	assert.equal(out.window, "any");
	assert.equal(out.language, "en");

	assert.equal(out.lanes.length, 3);
	assert.ok(out.lanes.every((lane) => lane.error === undefined));
	// The same page from three engines is one row, with all three named.
	assert.equal(out.items.length, 2);
	const onPage = out.items.find((item) => item.url === ON_TOPIC.url);
	assert.ok(onPage);
	assert.deepEqual([...onPage.engines].sort(), ["brave", "duckduckgo", "yahoo"]);
	assert.equal(onPage.publishedDate, "2026-11-12");
	assert.equal(onPage.icon, undefined);
	const offPage = out.items.find((item) => item.url === OFF_TOPIC.url);
	assert.ok(offPage);
	assert.ok(onPage.relevance > offPage.relevance);
	assert.ok(out.items.every((item) => item.ranked));
	assert.equal(out.meta.failed.length, 0);
});

test("a source that is turned away is reported by name, and the others still answer", async (t) => {
	mockFetch(t, backend({ duckduckgo: [] }));
	const out = await runSearch(deps(), { request: QUERY, language: "en" });
	const lane = out.lanes.find((entry) => entry.source === "duckduckgo");
	assert.deepEqual(lane?.error, { reason: "blocked", message: "DuckDuckGo did not answer" });
	assert.deepEqual(lane?.items, []);
	assert.deepEqual(out.meta.failed, [{ source: "duckduckgo", engine: "duckduckgo" }]);
	assert.ok(out.items.some((item) => item.source === "yahoo"));
});

test("a tab searches that tab's own sources", async (t) => {
	const calls = mockFetch(t, backend());
	const out = await runSearch(deps(), { request: "cat", vertical: "images", language: "en" });
	assert.equal(out.vertical, "images");
	assert.deepEqual(
		out.sources.map((id) => sourceById(id).label).sort(),
		sourcesOf("images")
			.filter((source) => source.defaultOn)
			.map((source) => source.label)
			.sort(),
	);
	assert.ok(to(calls, "/search").length >= 1);
	assert.ok(to(calls, "/relay").length === 0);
	assert.ok(out.items.length >= 1);
	assert.ok(out.items.every((item) => item.kind === "image"));
});

test("an explicit choice of sources wins over the judge", async (t) => {
	const calls = mockFetch(t, backend());
	const out = await runSearch(deps(), { request: QUERY, sources: ["wikipedia", "yahoo"], language: "en" });
	assert.deepEqual(out.sources, ["wikipedia", "yahoo"]);
	assert.equal(to(calls, "/search").length, 0);
	assert.deepEqual(out.items.map((item) => item.source).sort(), ["wikipedia", "yahoo"]);
});

test("the lead Wikipedia article also becomes the knowledge panel", async (t) => {
	mockFetch(t, backend());
	const out = await runSearch(deps(), { request: "einstein", sources: ["wikipedia"], language: "en" });
	assert.equal(out.items[0]?.title, "Albert Einstein");
	assert.deepEqual(out.meta.infobox, [
		{
			id: "https://en.wikipedia.org/wiki/Albert_Einstein",
			title: "Albert Einstein",
			content: "Albert Einstein was a theoretical physicist who is widely held to be one of the greatest and most influential scientists of all time.",
			thumbnail: null,
			url: "https://en.wikipedia.org/wiki/Albert_Einstein",
		},
	]);
});

test("the Wikipedia card is filled in from the article while its rows are scored", async (t) => {
	const base = backend();
	mockFetch(t, (url, call) => {
		// What the knowledge lookup asks for; everything else is the plain search above.
		if (url.hostname === "en.wikipedia.org" && url.searchParams.get("prop")?.includes("description")) {
			return Response.json({
				query: {
					pages: [
						{
							title: "Albert Einstein",
							description: "German-born theoretical physicist",
							thumbnail: { source: "https://upload.wikimedia.org/wikipedia/commons/d/d3/Albert_Einstein_Head_cleaned.jpg", width: 800, height: 990 },
						},
					],
				},
			});
		}
		return base(url, call);
	});
	const out = await runSearch(deps(), { request: "einstein", sources: ["wikipedia"], language: "en" });
	assert.equal(out.items.length, 1);
	assert.equal(out.meta.infobox[0]?.subtitle, "German-born theoretical physicist");
	assert.equal(out.meta.infobox[0]?.thumbnail, "https://upload.wikimedia.org/wikipedia/commons/d/d3/Albert_Einstein_Head_cleaned.jpg");
});

test("an article the judge finds unrelated to the search gets no card", async (t) => {
	// Asked about something it has nothing on, the encyclopedia still answers with some article.
	mockFetch(t, backend());
	const judge = new HeuristicJudge();
	judge.rerank = async () => ({ "wikipedia:wikipedia:1": 0.02 });
	const input: SearchInput = { request: "durable objects", sources: ["wikipedia"], language: "en" };
	const out = await runSearch(deps({ judge }), input);
	assert.equal(out.items.length, 1);
	assert.deepEqual(out.meta.infobox, []);

	// A judge that could not score at all does not take the card away with it.
	judge.rerank = async () => {
		throw new Error("judge down");
	};
	const unscored = await runSearch(deps({ judge }), input);
	assert.ok(unscored.lanes[0]?.error);
	assert.equal(unscored.meta.infobox[0]?.title, "Albert Einstein");
});

test("a search Wikipedia refuses is reported as a failure, not as an encyclopedia with nothing to say", async (t) => {
	const base = backend();
	mockFetch(t, (url, call) => (url.hostname === "en.wikipedia.org" ? Response.json({ error: { code: "ratelimited" } }) : base(url, call)));
	const out = await runSearch(deps(), { request: "einstein", sources: ["wikipedia"], language: "en" });
	assert.equal(out.lanes[0]?.error?.reason, "invalid");
	assert.deepEqual(out.items, []);
});

test("without the backend only the engines the Worker reaches itself are searched", async (t) => {
	mockFetch(t, backend());
	const out = await runSearch(deps({ searxng: undefined }), { request: "einstein", sources: ["wikipedia", "yahoo", "duckduckgo"], language: "en" });
	assert.deepEqual(out.meta.unavailable, ["yahoo", "duckduckgo"]);
	assert.deepEqual(out.sources, ["wikipedia"]);
	assert.equal(out.items.length, 1);
	assert.equal(out.items[0]?.kind, "reference");
});

test("a time window drops rows that are provably older, and tells the engine about it", async (t) => {
	const calls = mockFetch(
		t,
		backend({
			duckduckgo: [
				{ ...ON_TOPIC, publishedDate: "2026-01-01T00:00:00Z" },
				{ ...OFF_TOPIC, publishedDate: "2026-12-19T10:00:00Z" },
				{ url: "https://example.test/undated", title: "No date", content: "undated", engine: "duckduckgo" },
			],
		}),
	);
	const out = await runSearch(deps(), { request: QUERY, window: "week", sources: ["duckduckgo"], language: "en" });
	assert.equal(to(calls, "/search")[0]?.url.searchParams.get("time_range"), "week");
	assert.equal(out.lanes[0]?.stale, 1);
	assert.deepEqual(
		out.items.map((item) => item.url).sort(),
		["https://example.test/recipes", "https://example.test/undated"],
	);
});

test("page and safe search reach the engine and unsupported sources stay excluded", async (t) => {
	const calls = mockFetch(t, backend());
	const out = await runSearch(deps(), { request: QUERY, page: 2, safeSearch: 2, sources: ["duckduckgo", "yahoo"] });
	assert.deepEqual(out.sources, ["duckduckgo"]);
	assert.equal(to(calls, "/relay").length, 0);
	assert.equal(to(calls, "/search")[0]?.url.searchParams.get("pageno"), "2");
	assert.equal(to(calls, "/search")[0]?.url.searchParams.get("safesearch"), "2");
	assert.deepEqual(out.meta.unavailable, ["yahoo"]);
});

test("search operators and dates constrain streamed results even if engines return loose matches", async (t) => {
	const hit = { ...ON_TOPIC, url: "https://docs.example.org/guide.PDF?ref=1", title: "Worker rate limits", publishedDate: "2026-12-19T10:00:00Z" };
	const calls = mockFetch(t, backend({
		duckduckgo: [
			hit,
			{ ...hit, url: "https://notexample.org/guide.pdf" },
			{ ...hit, url: "https://docs.example.org/undated.pdf", publishedDate: undefined },
			{ ...hit, url: "https://docs.example.org/guide.html" },
			{ ...hit, url: "https://docs.example.org/archived.pdf", title: "Archived worker rate limits" },
			{ ...hit, url: "https://docs.example.org/missing-phrase.pdf", title: "Reference" },
			{ ...hit, url: "https://docs.example.org/old.pdf", publishedDate: "2026-12-17" },
		],
	}));
	const query = '"worker rate limits" -archived site:example.org filetype:pdf';
	const out = await runSearch(deps(), { request: query, from: "2026-12-18", to: "2026-12-19", sources: ["duckduckgo"] });
	assert.equal(to(calls, "/search")[0]?.url.searchParams.get("q"), query);
	assert.deepEqual(out.items.map((row) => row.url), [hit.url]);
});

test("the stream tells the intent first, rows as each source answers, and done last", async (t) => {
	mockFetch(t, backend());
	const events: SearchEvent[] = [];
	for await (const event of askStream(deps(), { request: QUERY, language: "en" })) events.push(event);
	const types = events.map((event) => event.type);
	assert.equal(types[0], "intent");
	assert.equal(types.at(-1), "done");
	assert.ok(types.includes("found"));
	// Every source ends with a lane, and its rows are announced before that lane arrives.
	for (const source of DEFAULT_SOURCE_IDS) {
		const laneAt = events.findIndex((event) => event.type === "lane" && event.source === source);
		assert.ok(laneAt !== -1, source);
		const foundAt = events.findIndex((event) => event.type === "found" && event.source === source);
		if (foundAt !== -1) assert.ok(foundAt < laneAt, source);
	}
});

test("a repeated search is answered from the cache, without asking anyone", async (t) => {
	const calls = mockFetch(t, backend());
	const cache = memoryLaneCache();
	const input: SearchInput = { request: QUERY, language: "en" };
	const first = await runSearch(deps({ cache }), input);
	const asked = calls.length;
	const second = await runSearch(deps({ cache }), input);
	assert.equal(calls.length, asked);
	assert.deepEqual(second.items.map((item) => item.url), first.items.map((item) => item.url));
});

test("a lane that came back empty is asked again, not remembered as empty", async (t) => {
	let answers = false;
	const calls = mockFetch(t, (url, call) => backend(answers ? {} : { duckduckgo: [] })(url, call));
	const cache = memoryLaneCache();
	const input: SearchInput = { request: QUERY, language: "en", sources: ["duckduckgo"] };
	const first = await runSearch(deps({ cache }), input);
	assert.ok(first.lanes[0]?.error, "the engine did not answer the first time");

	answers = true;
	const second = await runSearch(deps({ cache }), input);
	assert.equal(to(calls, "/search").length, 2);
	assert.deepEqual(second.lanes[0]?.items.map((item) => item.url), [ON_TOPIC.url, OFF_TOPIC.url]);
});

test("the source table is whole: unique ids, a transport each, a default for every tab", () => {
	assert.equal(new Set(SOURCES.map((source) => source.id)).size, SOURCES.length);
	for (const source of SOURCES) assert.ok(Boolean(source.sxng?.length) || Boolean(source.direct), source.id);
	for (const tab of TAB_IDS) assert.ok(sourcesOf(tab).some((source) => source.defaultOn), tab);
	assert.equal(sourceAvailable(sourceById("yahoo"), false), false);
	assert.equal(sourceAvailable(sourceById("yahoo"), true), true);
	assert.equal(sourceAvailable(sourceById("wikipedia"), false), true);
	assert.equal(sourceAvailable(sourceById("duckduckgo"), false), false);
	assert.deepEqual(DEFAULT_SOURCE_IDS, ["yahoo", "duckduckgo", "brave"]);
});
