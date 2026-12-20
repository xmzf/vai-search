import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCandidates } from "../src/judge/candidates.ts";
import { guarded, type Intent } from "../src/judge/judge.ts";
import { HeuristicJudge, queryTerms } from "../src/judge/heuristic.ts";
import { tokenize } from "../src/judge/tokens.ts";
import { SOURCES } from "../src/search/sources.ts";
import { mockFetch } from "./helpers.ts";

const judge = new HeuristicJudge();

async function intentOf(request: string): Promise<Intent> {
	return judge.inferIntent({ request, candidates: buildCandidates(request) });
}

test("buildCandidates keeps the request as typed first, then trimmed versions", () => {
	assert.deepEqual(buildCandidates("What is Rust?"), ["What is Rust", "Rust"]);
	assert.deepEqual(buildCandidates("show me the latest news about tokio on hacker news"), [
		"show me the latest news about tokio on hacker news",
		"tokio",
	]);
	assert.deepEqual(buildCandidates("帮我找一下最近一周的异步运行时的新闻"), ["帮我找一下最近一周的异步运行时的新闻", "异步运行时"]);
	assert.deepEqual(buildCandidates("rust async runtime"), ["rust async runtime"]);
});

test("tokenize drops function words and splits Chinese with the segmenter", () => {
	assert.deepEqual(tokenize("The quick brown fox and the lazy dog"), ["quick", "brown", "fox", "lazy", "dog"]);
	assert.deepEqual(tokenize("什么是异步运行时"), ["异步", "运行"]);
	assert.deepEqual(tokenize("C++ and Node.js"), ["c++", "node.js"]);
});

test("queryTerms weighs specific words higher than common ones", () => {
	const { terms } = queryTerms("rust 1.75 async");
	assert.ok((terms.get("1.75") ?? 0) > (terms.get("rust") ?? 0));
	assert.deepEqual([...queryTerms("什么是异步运行时").terms.keys()], ["异步", "运行"]);
});

test("intent: a news request wants the news sources and a week", async () => {
	const intent = await intentOf("latest news about rust async runtimes");
	assert.equal(intent.window.choice, "week");
	assert.ok(intent.sources.bingnews! >= 0.6);
	assert.equal(intent.judge, "heuristic");
	// DuckDuckGo News stays below the threshold, to spare the shared request budget.
	assert.ok(intent.sources.ddgnews! < 0.6);
});

test("intent: cue words lift the matching source; everything else keeps a floor", async () => {
	const crates = await intentOf("tokio crate for async rust");
	assert.ok(crates.sources.crates! >= 0.6);
	const videos = await intentOf("tokio tutorial video");
	assert.ok(videos.sources.youtube! >= 0.6);
	const papers = await intentOf("async rust 论文");
	assert.ok(papers.sources.arxiv! >= 0.6 || papers.sources.papers! >= 0.6);
	for (const source of SOURCES) assert.ok(crates.sources[source.id]! >= 0 && crates.sources[source.id]! <= 1, source.id);
});

test("intent: the open web is searched unless the request only makes sense on a platform", async () => {
	const open = await intentOf("how do rate limits work in Cloudflare Workers");
	assert.ok(open.sources.yahoo! >= 0.6 && open.sources.duckduckgo! >= 0.6 && open.sources.brave! >= 0.6);
	const scoped = await intentOf("what are people on reddit saying about tokio");
	assert.ok(scoped.sources.boardreader! >= 0.6);
	assert.ok(scoped.sources.yahoo! < 0.6);
});

test("intent: time words pick the window, the longest named wins", async () => {
	assert.equal((await intentOf("rust news today")).window.choice, "day");
	assert.equal((await intentOf("rust releases in the past year")).window.choice, "year");
	assert.equal((await intentOf("rust async runtime")).window.choice, "any");
});

test("rerank scores a hit that repeats the subject above one that only shares a word", async () => {
	const scores = await judge.rerank("rust async runtime", [
		{ id: "on", source: "yahoo", kind: "web", title: "Tokio: an async runtime for Rust", snippet: "Build reliable asynchronous applications" },
		{ id: "off", source: "yahoo", kind: "web", title: "Recipes for dinner", snippet: "Nothing about software" },
		{ id: "part", source: "yahoo", kind: "web", title: "Rust", snippet: "A programming language" },
	]);
	assert.ok(scores.on! > scores.part!);
	assert.ok(scores.part! > scores.off!);
	assert.ok(scores.on! <= 1 && scores.off! >= 0);
});

test("rerank gives every row a score, even empty ones", async () => {
	const scores = await judge.rerank("tokio", [{ id: "bare", source: "bingimages", kind: "image", title: "", snippet: "" }]);
	assert.equal(scores.bare, 0.5);
});

test("selectSpans hands every chosen source the same keyword query", async () => {
	const spans = await judge.selectSpans({ request: "what is the tokio async runtime", sources: ["yahoo", "arxiv"] });
	assert.equal(spans.queries.yahoo, spans.queries.arxiv);
	assert.ok(!/^(what|is)\b/i.test(spans.queries.yahoo ?? ""));
});

test("guarded: without a model the heuristic answers under its own name", async () => {
	const fallback = guarded(undefined);
	assert.equal(fallback.id, "heuristic");
	const intent = await fallback.inferIntent({ request: "rust", candidates: ["rust"], now: new Date() });
	assert.equal(intent.judge, "heuristic");
});

test("guarded: a model that fails hands the request to the heuristic", async (t) => {
	mockFetch(t, () => new Response("upstream unavailable", { status: 503 }));
	const auto = guarded({ providers: [{ provider: "typesafe", apiKey: "test-key" }] });
	assert.equal(auto.id, "auto");
	const intent = await auto.inferIntent({ request: "latest news about rust", candidates: buildCandidates("latest news about rust"), now: new Date() });
	assert.equal(intent.judge, "heuristic");
	assert.equal(intent.window.choice, "week");
});
