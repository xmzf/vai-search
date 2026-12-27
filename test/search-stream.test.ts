import assert from "node:assert/strict";
import { test } from "node:test";
import { VERIFICATION_REQUIRED } from "../src/api/search-protocol.ts";
import { validateSearchRequest } from "../src/api/validate.ts";
import { searchBody, SearchFailure, streamSearch } from "../web/search/stream.ts";
import { finishVerification, requestVerification, verification } from "../web/search/verification.ts";

const params = {
	q: "advanced search",
	vertical: "images",
	window: "any",
	sources: ["bingimages"],
	page: 3,
	sort: "best",
	safe: 2,
	from: "2025-01-01",
	to: "2025-12-31",
} as const;

test("browser and search API agree on page and filter parameters", () => {
	const body = searchBody({ ...params, sources: [...params.sources] }, "en");
	assert.deepEqual(validateSearchRequest(JSON.parse(JSON.stringify(body))), {
		q: params.q, vertical: params.vertical, w: params.window, s: [...params.sources],
		page: params.page, safe: params.safe, from: params.from, to: params.to, lang: "en",
	});
});

test("split UTF-8 rows survive malformed neighbors and an unterminated final overview after done", async (t) => {
	const done = { type: "done", totalMs: 17 };
	const overview = { type: "ai", mode: "overview", answer: { summary: "流式搜索 🌦️" } };
	const bytes = new TextEncoder().encode(`\r\nnull\n{broken}\n${JSON.stringify(done)}\r\n${JSON.stringify(overview)}`);
	const response = new Response(new ReadableStream({
		start(controller) {
			for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
			controller.close();
		},
	}));
	t.mock.method(globalThis, "fetch", async () => response);
	const seen: unknown[] = [];
	await streamSearch({ q: "weather" }, (event) => seen.push(event), new AbortController().signal);
	assert.deepEqual(seen, [done, overview]);
	assert.equal(response.body?.locked, false);
});

test("empty and incomplete streams, including a cut-off overview, report failure", async (t) => {
	const responses = [
		"",
		'{"type":"found","source":"bingimages","count":1}\n{"type":"do',
		'{"type":"done","totalMs":1}\n{"type":"ai_partial","mode":"overview","answer":{}}\n',
	];
	t.mock.method(globalThis, "fetch", async () => new Response(responses.shift()));
	while (responses.length) {
		await assert.rejects(streamSearch({ q: "example" }, () => {}, new AbortController().signal), (error) =>
			error instanceof SearchFailure && error.status === 502);
	}
});

test("in-stream server errors stop reading and are not exposed to the event consumer", async (t) => {
	let cancelled = false;
	const response = new Response(new ReadableStream({
		start(controller) {
			controller.enqueue(new TextEncoder().encode('{"type":"error","message":"details"}\n{"type":"done","totalMs":1}\n'));
		},
		cancel() { cancelled = true; },
	}));
	t.mock.method(globalThis, "fetch", async () => response);
	const seen: unknown[] = [];
	await assert.rejects(streamSearch({ q: "example" }, (event) => seen.push(event), new AbortController().signal), (error) =>
		error instanceof SearchFailure && error.status === 500 && error.message === "");
	assert.deepEqual(seen, []);
	assert.equal(cancelled, true);
	assert.equal(response.body?.locked, false);
});

test("a cancelled search stops dispatching even within the same chunk", async (t) => {
	const controller = new AbortController();
	const response = new Response('{"type":"done","totalMs":5}\n{"type":"ai","mode":"overview","reason":"failed"}\n');
	t.mock.method(globalThis, "fetch", async () => response);
	const seen: string[] = [];
	await assert.rejects(streamSearch({ q: "example" }, (event) => {
		seen.push(event.type);
		controller.abort();
	}, controller.signal), { name: "AbortError" });
	assert.deepEqual(seen, ["done"]);
	assert.equal(response.body?.locked, false);
});

test("cancelling an idle response interrupts the pending read and releases its lock", async (t) => {
	let notify!: () => void;
	const reading = new Promise<void>((resolve) => { notify = resolve; });
	let cancelled = false;
	const response = new Response(new ReadableStream({
		pull() { notify(); },
		cancel() { cancelled = true; },
	}, { highWaterMark: 0 }));
	t.mock.method(globalThis, "fetch", async () => response);
	const controller = new AbortController();
	const pending = streamSearch({ q: "example" }, () => {}, controller.signal);
	await reading;
	controller.abort();
	await assert.rejects(pending, { name: "AbortError" });
	assert.equal(cancelled, true);
	assert.equal(response.body?.locked, false);
});

test("consumer errors propagate and release the response reader", async (t) => {
	const response = new Response('{"type":"done","totalMs":1}\n');
	t.mock.method(globalThis, "fetch", async () => response);
	const failure = new Error("consumer failed");
	await assert.rejects(streamSearch({ q: "example" }, () => { throw failure; }, new AbortController().signal), failure);
	assert.equal(response.body?.locked, false);
});

test("a challenged request retries the same payload exactly once and reads the real search stream", async (t) => {
	const body = searchBody({ ...params, sources: [...params.sources] }, "en");
	const requests: unknown[] = [];
	t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
		requests.push(init.body);
		if (requests.length === 1) return Response.json({ error: VERIFICATION_REQUIRED, siteKey: "test-site" }, { status: 403 });
		return new Response('{"type":"done","totalMs":12}\n');
	});
	const pending = new Promise<void>((resolve) => {
		const unsubscribe = verification.subscribe(() => {
			const active = verification.get();
			if (!active) return;
			unsubscribe();
			assert.equal(active.siteKey, "test-site");
			finishVerification(active, true);
			resolve();
		});
	});
	const stream = streamSearch(body, (event) => assert.equal(event.type, "done"), new AbortController().signal);
	await Promise.all([stream, pending]);
	assert.deepEqual(requests, [JSON.stringify(body), JSON.stringify(body)]);
	assert.equal(verification.get(), null);
});

test("leaving a page cancels only its own wait for the shared verification", async () => {
	const first = new AbortController();
	const second = new AbortController();
	const gone = requestVerification("site", first.signal);
	const stays = requestVerification("site", second.signal);
	const pending = verification.get()!;
	assert.equal(pending.waiters.size, 2);
	first.abort();
	await assert.rejects(gone, { name: "AbortError" });
	assert.equal(verification.get(), pending);
	assert.equal(pending.waiters.size, 1);
	finishVerification(pending, false);
	assert.equal(await stays, false);
	assert.equal(verification.get(), null);
});
