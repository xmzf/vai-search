import assert from "node:assert/strict";
import { test } from "node:test";
import { mockFetch } from "./helpers.ts";
import { searchSearxng } from "../src/search/searxng.ts";
import type { EngineQuery } from "../src/search/types.ts";

type SxRow = Record<string, unknown>;
const QUERY: EngineQuery = { query: "rust async", language: "en", timeRange: "week", page: 2, maxResults: 10, safeSearch: 1 };
const CONFIG = { url: "https://gw.test/", key: "secret-key" };
const CLOAKED = "http:///go/v1/AWI9kQN-FycrayddEAH2dNuSEWMoVBOwYncGdJGYgG0V5zxtawyQPdGxK9Vd5CYbNIahPx";

/** One SearXNG answer with a row of every shape the Worker knows how to read. */
const BODY = {
	results: [
		{ url: "https://www.rust-lang.org/", title: "Rust &amp; async", content: "A <b>language</b>", engine: "brave", category: "general", score: 1.5 },
		{ url: CLOAKED, title: "Cloaked", content: "behind a redirect", engine: "brave", category: "general" },
		{
			url: "https://example.test/news",
			title: "News",
			content: "A report",
			engine: "bing news",
			category: "news",
			publishedDate: "2026-12-19T10:00:00Z",
			metadata: "12/19/2026 | Example Press",
		},
		{
			url: "https://example.test/i.jpg",
			title: "Image",
			engine: "bing images",
			category: "images",
			template: "images.html",
			img_src: "https://img.test/full.jpg",
			thumbnail_src: "https://img.test/thumb.jpg",
			resolution: "1600×914",
		},
		{ url: "https://example.test/v", title: "Video", engine: "bing videos", category: "videos", iframe_src: "https://player.test/v", thumbnail: "https://th.bing.com/th?id=v", length: "1:05:08", author: "Someone" },
		{
			url: "https://doi.org/10.1/x",
			title: "Paper",
			content: "An abstract",
			engine: "crossref",
			category: "science",
			template: "paper.html",
			authors: ["A", "B"],
			journal: "Nature",
			pub_year: 2024,
			doi: "10.1/x",
		},
		{
			url: "https://crates.io/crates/tokio",
			title: "tokio",
			content: "Rust / An async runtime",
			engine: "crates.io",
			category: "it",
			template: "packages.html",
			package_name: "tokio",
			popularity: 9,
			version: "1.0",
		},
		{ url: "ftp://not-http.test/", title: "Not http", engine: "brave" },
	],
	unresponsive_engines: [["duckduckgo", "Suspended: access denied"], "mwmbl"],
	corrections: ["rust async", 42],
	suggestions: ["tokio"],
	infoboxes: [
		{
			infobox: "Rust",
			content: "A <b>language</b> for safe code",
			id: "https://www.wikidata.org/.well-known/genid/x",
			urls: [{ url: "https://www.wikidata.org/.well-known/genid/x" }],
			img_src: "https://img.test/rust.png",
			attributes: [
				{ label: "Appeared", value: 2010 },
				{ label: "", value: "" },
			],
		},
	],
};

test("searchSearxng sends one engine per request, with the key, and reads every result shape", async (t) => {
	const calls = mockFetch(t, (url) =>
		url.hostname === "search.brave.com"
			? new Response('<html><a class="destination svelte-12edz7s" href="https://example.test/real">Go</a></html>')
			: Response.json(BODY),
	);
	const response = await searchSearxng(CONFIG, ["brave", "duckduckgo"], QUERY);

	const search = calls.find((call) => call.url.hostname === "gw.test");
	assert.ok(search);
	assert.equal(search.url.pathname, "/search");
	const params = search.url.searchParams;
	assert.equal(params.get("q"), "rust async");
	assert.equal(params.get("engines"), "brave,duckduckgo");
	assert.equal(params.get("language"), "en");
	assert.equal(params.get("safesearch"), "1");
	assert.equal(params.get("pageno"), "2");
	assert.equal(params.get("time_range"), "week");
	assert.equal(params.get("format"), "json");
	assert.equal(search.headers["x-vai-key"], "secret-key");

	assert.equal(response.items.length, 7);
	const [web, cloaked, news, image, video, paper, crate] = response.items;
	assert.equal(web?.kind, "web");
	assert.equal(web?.title, "Rust & async");
	assert.equal(web?.snippet, "A language");
	assert.equal(web?.meta?.engineScore, 1.5);
	assert.equal(cloaked?.url, "https://example.test/real");
	assert.equal(news?.kind, "news");
	assert.equal(news?.publishedAt, "2026-12-19T10:00:00Z");
	assert.equal(news?.source, "Example Press");
	assert.equal(image?.kind, "image");
	assert.equal(image?.media, "https://img.test/full.jpg");
	assert.equal(image?.thumbnail, "https://img.test/thumb.jpg");
	assert.deepEqual([image?.width, image?.height], [1600, 914]);
	assert.equal(image?.source, "example.test");
	assert.equal(video?.kind, "video");
	assert.equal(video?.media, "https://player.test/v");
	assert.equal(video?.thumbnail, "https://th.bing.com/th?id=v");
	assert.equal(video?.duration, 3908);
	assert.equal(video?.author, "Someone");
	assert.equal(paper?.kind, "paper");
	assert.equal(paper?.author, "A, B");
	assert.deepEqual(paper?.meta, { journal: "Nature", doi: "10.1/x", year: "2024" });
	assert.equal(crate?.kind, "code");
	assert.equal(crate?.snippet, "An async runtime");
	assert.deepEqual(crate?.meta, { name: "tokio", language: "Rust", stars: 9, version: "1.0" });

	assert.deepEqual(response.failed, ["duckduckgo", "mwmbl"]);
	assert.deepEqual(response.corrections, ["rust async"]);
	assert.deepEqual(response.suggestions, ["tokio"]);
	assert.deepEqual(response.infoboxes, [
		{
			id: "https://www.wikidata.org/.well-known/genid/x",
			title: "Rust",
			content: "A language for safe code",
			thumbnail: "https://img.test/rust.png",
			url: "https://www.wikidata.org/.well-known/genid/x",
			attributes: [{ label: "Appeared", value: "2010" }],
		},
	]);
});

test("a non-JSON answer is a typed failure", async (t) => {
	mockFetch(t, () => new Response("<html>not json</html>"));
	await assert.rejects(searchSearxng(CONFIG, ["brave"], QUERY), /non-JSON/);
});

test("what engines write into prose is read out: relative dates, authors, views, tags, scores", async (t) => {
	const NOW = Date.parse("2026-12-20T12:00:00Z");
	const rows: SxRow[] = [
		{ url: "https://example.test/a", title: "News", engine: "bing news", category: "news", content: "A report", metadata: "3 hours ago | Ars Technica", thumbnail: "https://www.bing.com/th?id=x" },
		{ url: "https://www.youtube.com/watch?v=1", title: "Course", engine: "bing videos", category: "videos", template: "videos.html", content: "733.3K views - May 21, 2024 - YouTube - BekBrace", length: "3:05:04", thumbnail: "https://th.bing.com/th?id=y" },
		{ url: "https://stackoverflow.com/q/1", title: "Why does it fail?", engine: "stackoverflow", category: "it", content: "[rust, rust-tokio] tanmoy // is answered // score: 7" },
		{ url: "https://pixabay.com/images/search/cats/", title: "20,000+ Free Cats & Cat Images - Pixabay pixabay.com", engine: "bing images", category: "images", template: "images.html", img_src: "https://cdn.pixabay.com/a.jpg", thumbnail_src: "https://ts4.mm.bing.net/th?id=z", resolution: "1280×850", source: "pixabay.com" },
		{ url: "http://arxiv.org/abs/2202.09741v5", title: "Visual Attention Network", engine: "arxiv", category: "science", template: "paper.html", content: "While originally designed…", publishedDate: "2022-02-20T06:35:18", authors: ["A", "B"], tags: ["cs.CV"] },
		{ url: "https://github.com/tokio-rs/tokio", title: "tokio-rs/tokio", engine: "github", category: "it", template: "packages.html", content: "Rust / A runtime for writing reliable asynchronous applications with Rust.", package_name: "tokio", maintainer: "tokio-rs", popularity: 34074, license_name: "MIT License", homepage: "https://tokio.rs", publishedDate: "2026-12-20T04:29:55+00:00", tags: ["asynchronous", "networking"] },
	];
	mockFetch(t, () => Response.json({ results: rows }));
	const { items } = await searchSearxng(CONFIG, ["bing news"], QUERY, undefined, NOW);

	assert.equal(items[0]?.publishedAt, "2026-12-20T09:00:00Z");
	assert.equal(items[0]?.source, "Ars Technica");
	assert.equal(items[0]?.thumbnail, "https://www.bing.com/th?id=x");
	assert.equal(items[1]?.kind, "video");
	assert.equal(items[1]?.author, "BekBrace");
	assert.equal(items[1]?.source, "YouTube");
	assert.equal(items[1]?.publishedAt, "2024-05-21");
	assert.equal(items[1]?.duration, 11104);
	assert.equal(items[1]?.meta?.views, 733300);
	assert.equal(items[1]?.snippet, "");
	assert.equal(items[2]?.kind, "discussion");
	assert.equal(items[2]?.author, "tanmoy");
	assert.deepEqual(items[2]?.meta, { tags: "rust, rust-tokio", state: "is answered", votes: 7 });
	assert.equal(items[2]?.snippet, "");
	assert.equal(items[3]?.title, "20,000+ Free Cats & Cat Images");
	assert.equal(items[3]?.source, "pixabay.com");
	assert.equal(items[4]?.url, "https://arxiv.org/abs/2202.09741v5");
	assert.equal(items[4]?.publishedAt, "2022-02-20T06:35:18Z");
	assert.deepEqual(items[4]?.meta, { year: "2022", tags: "cs.CV" });
	assert.equal(items[5]?.meta?.stars, 34074);
	assert.equal(items[5]?.author, "tokio-rs");
	assert.equal(items[5]?.meta?.homepage, "https://tokio.rs");
	assert.equal(items[5]?.meta?.updated, "2026-12-20");
	assert.equal(items[5]?.snippet, "A runtime for writing reliable asynchronous applications with Rust.");
});

test("a refused request is reported as blocked", async (t) => {
	mockFetch(t, () => new Response("denied", { status: 403 }));
	await assert.rejects(searchSearxng(CONFIG, ["brave"], QUERY), (error: unknown) => (error as { reason?: string }).reason === "blocked");
});
