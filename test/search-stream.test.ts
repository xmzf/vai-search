import assert from "node:assert/strict";
import { test } from "node:test";
import { VERIFICATION_REQUIRED } from "../src/api/search-protocol.ts";
import { validateSearchRequest } from "../src/api/validate.ts";
import { searchBody, streamSearch } from "../web/search/stream.ts";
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
