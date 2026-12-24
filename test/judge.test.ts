import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCandidates } from "../src/judge/candidates.ts";
import { cachedJudge, guarded, type Intent, type Judge } from "../src/judge/judge.ts";
import { HeuristicJudge, queryTerms } from "../src/judge/heuristic.ts";
import { tokenize } from "../src/judge/tokens.ts";
import { memoryLaneCache } from "../src/search/cache.ts";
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

test("a failing Jev route hands the request to the next provider (Clef)", async (t) => {
	const calls = mockFetch(t, () => new Response(JSON.stringify({ error: { type: "payment_required" } }), { status: 402 }));
	const clefRuns: { model: string; questions: Record<string, { type: string }> }[] = [];
	const ai = {
		run: async (model: string, inputs: unknown) => {
			const body = inputs as { questions: Record<string, { type: string }> };
			clefRuns.push({ model, questions: body.questions });
			const answers: Record<string, unknown> = {};
			for (const [key, question] of Object.entries(body.questions)) {
				if (key === "window") answers[key] = { type: "choice", choice: "week", probabilities: { week: 1 }, confidence: 1 };
				else if (key.startsWith("want_")) answers[key] = { type: "noul", noul: key === "want_yahoo" ? 0.9 : 0.1 };
				else if (question.type === "choice") answers[key] = { type: "choice", choice: "c0", probabilities: { c0: 1 }, confidence: 1 };
				else answers[key] = { type: "noul", noul: 0.5 };
			}
			return { answers, usage: {} };
		},
	};
	const auto = guarded({ providers: [{ provider: "typesafe", apiKey: "test-key" }, { provider: "clef", ai }] });
	const request = "what are people saying about tokio";
	const intent = await auto.inferIntent({ request, candidates: buildCandidates(request), now: new Date("2026-12-21T00:00:00Z") });
	assert.equal(calls.length, 3, "Jev was tried first, in its batches of 8 questions");
	assert.equal(clefRuns.length, 1);
	assert.equal(clefRuns[0]!.model, "@cf/cloudflare/clef");
	assert.equal(Object.keys(clefRuns[0]!.questions).filter((key) => key.startsWith("want_")).length, 16);
	assert.equal(intent.judge, "clef");
	assert.equal(intent.window.choice, "week");
	assert.equal(intent.sources.yahoo, 0.9);
});

test("an unauthorised or rejected Jev request also falls back to Clef", async (t) => {
	mockFetch(t, () => new Response("unauthorized", { status: 401 }));
	let runs = 0;
	const ai = {
		run: async () => {
			runs += 1;
			return { answers: {}, usage: {} };
		},
	};
	const auto = guarded({ providers: [{ provider: "typesafe", apiKey: "bad-key" }, { provider: "clef", ai }] });
	const intent = await auto.inferIntent({ request: "tokio", candidates: ["tokio"], now: new Date() });
	assert.equal(runs, 1);
	assert.equal(intent.judge, "clef");
});

test("a model judge asks one question per distinct source ask, not one per source", async (t) => {
	const calls = mockFetch(t, (_url, call) => {
		const body = JSON.parse(String(call.init.body)) as { questions: Record<string, { type: string }> };
		const answers: Record<string, unknown> = {};
		for (const [key, question] of Object.entries(body.questions)) {
			if (key === "window") answers[key] = { type: "choice", choice: "any", probabilities: { any: 1 }, confidence: 1 };
			else if (key.startsWith("want_")) answers[key] = { type: "noul", noul: key === "want_yahoo" ? 0.9 : 0.1 };
			else if (question.type === "choice" && (key === "query" || key === "entity")) {
				answers[key] = { type: "choice", choice: "c0", probabilities: { c0: 1 }, confidence: 1 };
			}
		}
		return new Response(JSON.stringify({ answers, usage: {} }), { status: 200 });
	});
	const auto = guarded({ providers: [{ provider: "typesafe", apiKey: "test-key" }] });
	const request = "what are people saying about tokio";
	const intent = await auto.inferIntent({ request, candidates: buildCandidates(request), now: new Date("2026-12-21T00:00:00Z") });
	const bodies = calls.map((call) => JSON.parse(String(call.init.body)) as { questions: Record<string, unknown> });
	// JevModel accepts at most 8 questions per request, so the 20 questions arrive in batches.
	assert.equal(bodies.length, 3);
	for (const body of bodies) assert.ok(Object.keys(body.questions).length <= 8);
	const questions = Object.assign({}, ...bodies.map((body) => body.questions)) as Record<string, unknown>;
	const wantKeys = Object.keys(questions).filter((key) => key.startsWith("want_"));
	assert.equal(wantKeys.length, 16);
	assert.ok(!Object.keys(questions).some((key) => key.startsWith("source_")));
	// Yahoo, DuckDuckGo, Brave and Mwmbl share one ask, so one answer covers all four.
	assert.equal(intent.sources.yahoo, 0.9);
	assert.equal(intent.sources.duckduckgo, intent.sources.yahoo);
	assert.equal(intent.sources.brave, intent.sources.yahoo);
	assert.equal(intent.sources.mwmbl, intent.sources.yahoo);
	assert.equal(intent.sources.bingnews, intent.sources.ddgnews);
});

test("a model judge skips source questions when the tab already fixed the sources", async (t) => {
	const calls = mockFetch(t, (_url, call) => {
		const body = JSON.parse(String(call.init.body)) as { questions: Record<string, { type: string }> };
		const answers: Record<string, unknown> = { window: { type: "choice", choice: "week", probabilities: { week: 1 }, confidence: 1 } };
		for (const [key, question] of Object.entries(body.questions)) {
			if (question.type === "choice" && key !== "window") {
				answers[key] = { type: "choice", choice: "c0", probabilities: { c0: 1 }, confidence: 1 };
			}
		}
		return new Response(JSON.stringify({ answers, usage: {} }), { status: 200 });
	});
	const auto = guarded({ providers: [{ provider: "typesafe", apiKey: "test-key" }] });
	const intent = await auto.inferIntent({
		request: "rust news today",
		candidates: buildCandidates("rust news today"),
		now: new Date(),
		chooseSources: false,
	});
	const body = JSON.parse(String(calls[0]!.init.body)) as { questions: Record<string, unknown> };
	assert.ok(!Object.keys(body.questions).some((key) => key.startsWith("want_") || key.startsWith("source_")));
	assert.equal(intent.window.choice, "week");
	assert.equal(intent.sources.yahoo, 0);
});

test("span selection sends the candidates once, in the choice criteria", async (t) => {
	const calls = mockFetch(t, (_url, call) => {
		const body = JSON.parse(String(call.init.body)) as { questions: Record<string, { criteria: Record<string, string> }> };
		const answers: Record<string, unknown> = {};
		for (const [key, question] of Object.entries(body.questions)) {
			if (!key.startsWith("span")) continue;
			const options = Object.keys(question.criteria);
			const choice = options[1] ?? options[0]!;
			const probability = key === "span__0" ? 0.9 : 0.4;
			answers[key] = { type: "choice", choice, probabilities: { [choice]: probability }, confidence: probability };
		}
		return new Response(JSON.stringify({ answers, usage: {} }), { status: 200 });
	});
	const auto = guarded({ providers: [{ provider: "typesafe", apiKey: "test-key" }] });
	const spans = await auto.selectSpans({ request: "what is the tokio async runtime", sources: ["yahoo", "duckduckgo"] });
	const bodies = calls.map((call) => JSON.parse(String(call.init.body)) as {
		state: Record<string, unknown>;
		questions: Record<string, { criteria: Record<string, string> }>;
	});
	for (const body of bodies) assert.ok(!("candidateQueries" in body.state));
	// JevModel accepts at most 20 options per choice, so a longer list is asked in balanced slices.
	const slices = bodies.flatMap((body) => Object.values(body.questions));
	assert.ok(slices.length > 1, "the candidates do not fit in one slice");
	for (const slice of slices) assert.ok(Object.keys(slice.criteria).length <= 20);
	const first = bodies[0]!.questions["span__0"]!.criteria;
	assert.equal(spans.queries.yahoo, first.c1);
	assert.equal(spans.queries.duckduckgo, spans.queries.yahoo);
});

test("typesafe rerank keeps each request within 8 questions and its own rows", async (t) => {
	const calls = mockFetch(t, (_url, call) => {
		const body = JSON.parse(String(call.init.body)) as { questions: Record<string, unknown> };
		const answers: Record<string, unknown> = {};
		for (const key of Object.keys(body.questions)) answers[key] = { type: "noul", noul: 0.5 };
		return new Response(JSON.stringify({ answers, usage: {} }), { status: 200 });
	});
	const auto = guarded({ providers: [{ provider: "typesafe", apiKey: "test-key" }] });
	const items = Array.from({ length: 9 }, (_, i) => ({ id: `i${i}`, source: "yahoo" as const, kind: "web" as const, title: `T${i}`, snippet: "s" }));
	const scores = await auto.rerank("tokio", items);
	assert.equal(calls.length, 2);
	for (const call of calls) {
		const body = JSON.parse(String(call.init.body)) as { state: { results: unknown[] }; questions: Record<string, unknown> };
		assert.ok(Object.keys(body.questions).length <= 8);
		assert.equal(body.state.results.length, Object.keys(body.questions).length);
	}
	assert.equal(Object.keys(scores).length, 9);
});

test("rerank clips snippets and keeps the per-row wording short", async (t) => {
	const calls = mockFetch(t, (_url, call) => {
		const body = JSON.parse(String(call.init.body)) as { questions: Record<string, unknown> };
		const answers: Record<string, unknown> = {};
		for (const key of Object.keys(body.questions)) answers[key] = { type: "noul", noul: 0.5 };
		return new Response(JSON.stringify({ answers, usage: {} }), { status: 200 });
	});
	const auto = guarded({ providers: [{ provider: "typesafe", apiKey: "test-key" }] });
	const scores = await auto.rerank("tokio", [{ id: "a", source: "yahoo", kind: "web", title: "Tokio", snippet: "x".repeat(400) }]);
	const body = JSON.parse(String(calls[0]!.init.body)) as {
		state: { results: { snippet: string }[] };
		questions: Record<string, { criteria: { true: string; false: string } }>;
	};
	assert.ok(body.state.results[0]!.snippet.length <= 160);
	assert.ok(body.questions.r0!.criteria.false.length < 80);
	assert.equal(scores.a, 0.5);
});

test("cached judge answers a repeated request without calling the model again", async () => {
	let intentCalls = 0;
	let spanCalls = 0;
	let rerankCalls = 0;
	const base: Judge = {
		id: "stub",
		inferIntent: async () => {
			intentCalls += 1;
			return {
				window: { choice: "any", confidence: 1 },
				sources: {} as Intent["sources"],
				query: { index: 0, confidence: 1 },
				entity: { index: 0, confidence: 1 },
				overview: 0.5,
				judge: "stub",
			};
		},
		selectSpans: async () => {
			spanCalls += 1;
			return { queries: { yahoo: "tokio" } };
		},
		rerank: async (_request, items) => {
			rerankCalls += 1;
			return Object.fromEntries(items.map((item) => [item.id, 0.7]));
		},
	};
	const judge = cachedJudge(base, memoryLaneCache(), "stub");
	const now = new Date("2026-12-21T00:00:00Z");
	const input = { request: "tokio", candidates: ["tokio"], now, chooseSources: true };
	assert.deepEqual(await judge.inferIntent(input), await judge.inferIntent(input));
	assert.equal(intentCalls, 1);
	await judge.inferIntent({ ...input, chooseSources: false });
	assert.equal(intentCalls, 2);
	await judge.selectSpans({ request: "tokio", sources: ["yahoo"] });
	await judge.selectSpans({ request: "tokio", sources: ["yahoo"] });
	assert.equal(spanCalls, 1);
	const items = [{ id: "x", source: "yahoo" as const, kind: "web" as const, title: "Tokio", snippet: "s" }];
	assert.equal((await judge.rerank("tokio", items)).x, 0.7);
	assert.equal((await judge.rerank("tokio", items)).x, 0.7);
	assert.equal(rerankCalls, 1);
});
