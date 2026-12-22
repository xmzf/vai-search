import assert from "node:assert/strict";
import { test } from "node:test";
import { buildAnswer, normaliseCitations, normaliseDraft, parseJsonObject, pickSources, AI_ANSWER_VERSION } from "../src/ai/answer.ts";
import { buildMessages, languageName } from "../src/ai/prompt.ts";
import { streamSummary, textOf, summaryConfig } from "../src/ai/generate.ts";
import { partialAnswer } from "../src/ai/partial.ts";
import { AI_DAILY_PER_IP, AI_PER_MINUTE_PER_IP, kvLimitStore, takeConversationTurn } from "../src/ai/limits.ts";
import { aiService } from "../src/ai/service.ts";
import { clearMemoryCache, memoryLaneCache } from "../src/search/cache.ts";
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
  assert.equal(answer.prompt, "v8");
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
  assert.match(messages[0]!.content, /Markdown is welcome/);
  assert.match(messages[0]!.content, /fenced code blocks/);
  assert.match(messages[1]!.content, /\[1\] One/);
});

test("Markdown and code blocks survive normalisation; citations inside code are ignored", () => {
  const { text, cites } = normaliseCitations("**Bold** [1]\n```js\nconst x = {a: 2}; // [2]\n```\n`[3]` and [4]", 4);
  assert.deepEqual(cites, [1, 4]);
  assert.match(text, /\*\*Bold\*\* \[1\]/);
  assert.match(text, /```js\nconst x = \{a: 2\}; \/\/ \[2\]\n```/);
  assert.match(text, /`\[3\]` and \[4\]/);

  const draftObject = {
    heading: "**Title**",
    summary: "Use **bold** and:\n```js\nconst x = {a: 1};\n```\nSee [1].",
    sections: [{ heading: "Steps", bullets: [{ text: "Run `npm i`:\n```sh\nnpm i foo\n``` [1]", cites: [1] }] }],
  };
  const raw = `Here you go:\n\`\`\`json\n${JSON.stringify(draftObject)}\n\`\`\``;
  const draft = normaliseDraft(parseJsonObject(raw), 3, "full");
  assert.ok(draft);
  assert.equal(draft.heading, "Title");
  assert.match(draft.summary, /\*\*bold\*\*/);
  assert.match(draft.summary, /```js\nconst x = \{a: 1\};\n```/);
  assert.match(draft.sections[0]!.bullets[0]!.text, /```sh\nnpm i foo\n```/);
});

test("the prompt makes the answer language follow the user's interface language", () => {
  const messages = buildMessages(
    "full",
    "deepseek 是什么",
    "en",
    [{ n: 1, title: "One", url: "https://one.example", site: "one.example", snippet: "S" }],
    [{ q: "earlier?", a: "earlier answer [1]" }],
  );
  assert.match(messages[0]!.content, /interface language is English/);
  assert.match(messages[0]!.content, /must be written in English/);
  assert.match(messages[0]!.content, /You are vAI/);
  assert.match(messages[0]!.content, /never claim to be ChatGPT/);
  assert.match(messages[1]!.content, /Conversation so far/);
  assert.match(messages[1]!.content, /earlier answer \[1\]/);
  assert.equal(languageName("zh-CN"), "Simplified Chinese (简体中文)");
  assert.equal(languageName("en"), "English");
});

test("prompt history respects the 100k context budget", () => {
  const huge = "x".repeat(20_000);
  const history = Array.from({ length: 6 }, (_, i) => ({ q: `q${i}`, a: huge }));
  const messages = buildMessages("full", "latest", "en", [{ n: 1, title: "One", url: "https://one.example", site: "one.example", snippet: "S" }], history);
  assert.ok(messages[1]!.content.length <= 100_000 + 2_000);
  assert.match(messages[1]!.content, /q5/);
  assert.match(messages[1]!.content, /q2/);
  assert.doesNotMatch(messages[1]!.content, /User: q0/);
});

test("partial JSON yields growing text while the rest is still arriving", () => {
  const first = partialAnswer('{"heading":"标题","summary":"第一句 [1]', "full", 3, sources);
  assert.equal(first.heading, "标题");
  assert.equal(first.summary, "第一句 [1]");
  assert.equal(first.sections.length, 0);
  assert.deepEqual(first.sources.map((s) => s.n), [1, 2, 3]);
  const more = partialAnswer(
    '{"heading":"标题","summary":"第一句 [1]。","sections":[{"heading":"节","bullets":[{"text":"要点 [2]","cites":[2]},{"text":"第二',
    "full",
    3,
    sources,
  );
  assert.equal(more.summary, "第一句 [1]。");
  assert.equal(more.sections[0]!.heading, "节");
  assert.equal(more.sections[0]!.bullets[0]!.text, "要点 [2]");
  assert.deepEqual(more.sections[0]!.bullets[0]!.cites, [2]);
  // The second bullet has started arriving; its text is already shown partially.
  assert.equal(more.sections[0]!.bullets.length, 2);
  assert.equal(more.sections[0]!.bullets[1]!.text, "第二");
});

test("streamSummary reads SSE deltas and ignores reasoning text", async (t) => {
  const original = globalThis.fetch;
  globalThis.fetch = (async () => {
    const encoder = new TextEncoder();
    const chunks = [
      'data: {"choices":[{"delta":{"reasoning_content":"hidden"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"{\\"heading\\":\\"H\\","}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"\\"summary\\":\\"S [1]\\"}"}}]}\n\n',
      "data: [DONE]\n\n",
    ];
    const stream = new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    });
    return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const pieces: string[] = [];
  for await (const piece of streamSummary(
    { provider: "openai", apiKey: "k", baseUrl: "https://x/v1", model: "demo" },
    "overview",
    { query: "q", language: "zh-CN", sources: [{ n: 1, title: "One", url: "https://one.example", site: "one.example", snippet: "S" }] },
  )) {
    pieces.push(piece);
  }
  assert.equal(pieces.join(""), '{"heading":"H","summary":"S [1]"}');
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
  clearMemoryCache();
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

test("follow-ups carry conversation history without sharing or reusing cached answers", async (t) => {
  let calls = 0;
  const prompts: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_, init) => {
    calls += 1;
    prompts.push(String(init?.body));
    return new Response(
      JSON.stringify({ choices: [{ message: { content: '{"heading":"Head","summary":"A [1] and [2] and [3].","sections":[]}' } }] }),
      { status: 200 },
    );
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  clearMemoryCache();
  const service = aiService({ provider: "openai", apiKey: "k", baseUrl: "https://x/v1", model: "demo" }, memoryLaneCache());
  const base = { query: "what is X", language: "zh-CN", window: "any" as const, items: sources };
  await service.full(base);
  await service.full(base);
  assert.equal(calls, 1);
  const followUp = { ...base, query: "when was it founded", history: [{ q: "what is X", a: "X is a company [1]." }] };
  assert.ok((await service.full(followUp)).answer);
  assert.ok((await service.full(followUp)).answer);
  assert.equal(calls, 3);
  assert.match(prompts[2]!, /X is a company/);
  assert.equal((await service.full(base)).answer?.cached, true);
});

test("uncached conversations are capped per client each day", async (t) => {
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
  clearMemoryCache();
  const service = aiService({ provider: "openai", apiKey: "k", baseUrl: "https://x/v1", model: "demo" }, memoryLaneCache());
  const request = { language: "en", window: "any" as const, items: sources, clientId: "ip-hash" };
  for (let i = 0; i < AI_DAILY_PER_IP; i += 1) {
    const outcome = await service.full({ ...request, query: `question ${i}` });
    assert.ok(outcome.answer, `generation ${i}`);
  }
  const limited = await service.full({ ...request, query: "one more" });
  assert.equal(limited.reason, "limited");
  assert.equal(limited.answer, undefined);
  assert.equal(calls, AI_DAILY_PER_IP);
  // A different client still gets through the same day.
  const other = await service.full({ ...request, query: "another client", clientId: "other-ip" });
  assert.ok(other.answer);
});

test("each IP gets 10 AI conversations a day and at most 8 a minute", async () => {
  clearMemoryCache();
  const store = kvLimitStore(memoryLaneCache());
  const base = new Date("2026-12-21T12:00:00Z");
  for (let i = 0; i < AI_PER_MINUTE_PER_IP; i += 1) {
    assert.equal(await takeConversationTurn(store, "ip", base), true, `turn ${i}`);
  }
  // One more in the same minute is refused by the burst guard.
  assert.equal(await takeConversationTurn(store, "ip", base), false);
  // Across later minutes two more fit into the daily ten, the next is refused.
  assert.equal(await takeConversationTurn(store, "ip", new Date(base.getTime() + 60_000)), true);
  assert.equal(await takeConversationTurn(store, "ip", new Date(base.getTime() + 120_000)), true);
  assert.equal(await takeConversationTurn(store, "ip", new Date(base.getTime() + 180_000)), false);
  // Another address has its own budget.
  assert.equal(await takeConversationTurn(store, "other-ip", base), true);
});
