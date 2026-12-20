import assert from "node:assert/strict";
import { test } from "node:test";
import { buildAnswer, normaliseCitations, normaliseDraft, parseJsonObject, pickSources, AI_ANSWER_VERSION } from "../src/ai/answer.ts";
import { buildMessages } from "../src/ai/prompt.ts";
import { textOf, summaryConfig } from "../src/ai/generate.ts";
import { aiService } from "../src/ai/service.ts";
import { memoryLaneCache } from "../src/search/cache.ts";
import { row } from "./helpers.ts";

const sources = [
  row({ id: "a", url: "https://one.example/page", title: "One", snippet: "about one" }),
  row({ id: "b", url: "https://two.example/page", title: "Two", snippet: "about two" }),
  row({ id: "c", url: "https://three.example/page", title: "Three", snippet: "about three" }),
];

test("citations keep only valid numbers and become [n]", () => {
  const { text, cites } = normaliseCitations("Alpha [1] and 【2】 but [9] or [0]", 3);
  assert.equal(text, "Alpha [1] and [2] but or");
  assert.deepEqual(cites, [1, 2]);
});

test("a JSON draft is cleaned and mapped back to real result rows", () => {
  const draft = normaliseDraft(
    parseJsonObject('```json\n{"heading":"**A** title","summary":"Facts [1] and [2]. Bad [7].","sections":[{"heading":"Part","bullets":[{"text":"More [3]","cites":[1]}]}]}\n```'),
    3,
    "full",
  );
  assert.ok(draft);
  assert.equal(draft.heading, "A title");
  assert.equal(draft.summary, "Facts [1] and [2]. Bad.");
  assert.deepEqual(draft.sections[0]!.bullets[0], { text: "More [3]", cites: [1, 3] });
  const answer = buildAnswer(draft, "full", sources, "demo-model", 123);
  assert.ok(answer);
  assert.equal(answer.version, AI_ANSWER_VERSION);
  assert.equal(answer.prompt, "v2");
  assert.deepEqual(answer.sources.map((s) => s.url), sources.map((s) => s.url));
  assert.equal(answer.sources[0]!.host, "one.example");
});

test("an uncited draft is rejected", () => {
  const draft = normaliseDraft({ summary: "No citations here" }, 3, "overview");
  assert.ok(draft);
  assert.equal(buildAnswer(draft, "overview", sources, "demo", 1), null);
});

test("prompt lists sources by number and forbids inventing URLs", () => {
  const messages = buildMessages("overview", "what is X", "zh-CN", [
    { n: 1, title: "One", url: "https://one.example", site: "one.example", snippet: "S" },
  ]);
  assert.equal(messages.length, 2);
  assert.match(messages[0]!.content, /single JSON object/);
  assert.match(messages[0]!.content, /Never invent facts/);
  assert.match(messages[1]!.content, /\[1\] One/);
});

test("chat text is read from either provider's response shape", () => {
  assert.equal(textOf({ choices: [{ message: { content: "hello" } }] }), "hello");
  assert.equal(textOf({ result: { response: '{"heading":"H"}' } }), '{"heading":"H"}');
  assert.equal(textOf({}), "");
});

test("summary config needs a real key, endpoint and model", () => {
  assert.equal(summaryConfig({ SUMMARY_API_KEY: "unset", SUMMARY_BASE_URL: "https://x/v1", SUMMARY_MODEL: "m" }), undefined);
  const config = summaryConfig({ SUMMARY_API_KEY: "real", SUMMARY_BASE_URL: "https://x/v1/", SUMMARY_MODEL: "m" });
  assert.deepEqual(config, { provider: "openai", apiKey: "real", baseUrl: "https://x/v1", model: "m" });
});

test("pickSources keeps on-topic text pages, without near-duplicates", () => {
  const picked = pickSources([
    row({ id: "img", kind: "image", url: "https://img.example/p" }),
    row({ id: "off", url: "https://off.example/p", relevance: 0.1 }),
    ...sources,
    row({ id: "dup", url: "https://one.example/page?v=2", title: "One again" }),
  ], 3);
  assert.deepEqual(picked.map((item) => item.id), ["a", "b", "c"]);
});

test("AI answers are generated once, then reused from the cache", async (t) => {
  let calls = 0;
  const original = globalThis.fetch;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response(
      JSON.stringify({ choices: [{ message: { content: '{"heading":"Head","summary":"A [1] and [2] and [3].","sections":[]}' } }] }),
      { status: 200 },
    );
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const service = aiService(
    { provider: "openai", apiKey: "k", baseUrl: "https://x/v1", model: "demo" },
    memoryLaneCache(),
  );
  const request = { query: "what is X", language: "zh-CN", window: "any" as const, items: sources };
  const first = await service.overview(request);
  assert.ok(first.answer);
  assert.equal(calls, 1);
  assert.equal(first.answer.sources.length, 3);
  assert.equal(first.answer.model, "demo");
  const second = await service.overview(request);
  assert.equal(calls, 1);
  assert.equal(second.answer?.cached, true);
  assert.equal(second.answer?.summary, first.answer.summary);
  // The AI mode has its own cached answer, so it calls the model once more.
  await service.full(request);
  assert.equal(calls, 2);
});
