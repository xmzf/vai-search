import assert from "node:assert/strict";
import { test } from "node:test";
import { mockFetch } from "./helpers.ts";
import { braveToken, revealBraveLinks } from "../src/search/brave.ts";
import type { RawResult } from "../src/search/types.ts";

const TOKEN = "AWI9kQN-FycrayddEAH2dNuSEWMoVBOwYncGdJGYgG0V5zxtawyQPdGxK9Vd5CYbNIahPx";
const TARGET = "https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/";
const PAGE = (url: string) =>
	`<html><body>The link you followed is sending you to <strong class="host">example.test</strong>: <a class="destination svelte-12edz7s" href="${url}">Go</a></body></html>`;

function brave(url: string): RawResult {
	return { kind: "web", engine: "brave", title: "A title", url, snippet: "", publishedAt: null };
}

test("braveToken tells a cloaked link from a real address", () => {
	assert.equal(braveToken(`http:///go/v1/${TOKEN}`), TOKEN);
	assert.equal(braveToken(`https://search.brave.com/go/v1/${TOKEN}?confirm&r=1`), TOKEN);
	assert.equal(braveToken("https://developers.cloudflare.com/a"), null);
});

test("a trusted redirect answers with the address in the Location header", async (t) => {
	const calls = mockFetch(t, () => new Response(null, { status: 302, headers: { location: TARGET } }));
	const [item] = await revealBraveLinks([brave(`http:///go/v1/${TOKEN}`)]);
	assert.equal(calls.length, 1);
	assert.equal(calls[0]?.url.href, `https://search.brave.com/go/v1/${TOKEN}`);
	assert.equal(calls[0]?.init.redirect, "manual");
	assert.equal(item?.url, TARGET);
});

test("an interstitial page still names the address, and the entity in it is decoded", async (t) => {
	mockFetch(t, () => new Response(PAGE("https://example.test/a?b=1&amp;c=2")));
	const [item] = await revealBraveLinks([brave(`http:///go/v1/${TOKEN}`)]);
	assert.equal(item?.url, "https://example.test/a?b=1&c=2");
});

test("the interstitial is read whichever order the attributes come in", async (t) => {
	mockFetch(t, () => new Response(`<html><a href="${TARGET}" class="destination svelte-12edz7s">Go</a></html>`));
	const [item] = await revealBraveLinks([brave(`http:///go/v1/${TOKEN}`)]);
	assert.equal(item?.url, TARGET);
});

test("results that stay cloaked are dropped; other engines are left alone", async (t) => {
	const other: RawResult = { ...brave("https://example.test/direct"), engine: "duckduckgo" };
	mockFetch(t, () => new Response("<html>no destination here</html>"));
	const items = await revealBraveLinks([brave(`http:///go/v1/${TOKEN}`), other]);
	assert.equal(items.length, 1);
	assert.equal(items[0], other);
});

test("nothing is asked when no link is cloaked, and at most ten links are resolved", async (t) => {
	let calls = mockFetch(t, () => new Response("<html></html>"));
	await revealBraveLinks([other()]);
	assert.equal(calls.length, 0);

	calls = mockFetch(t, () => new Response("<html></html>"));
	await revealBraveLinks(Array.from({ length: 14 }, (_, i) => brave(`http:///go/v1/${TOKEN.slice(0, 20)}${String(i).padStart(2, "0")}`)));
	assert.equal(calls.length, 10);
});

function other(): RawResult {
	return { ...brave("https://example.test/direct"), engine: "duckduckgo" };
}
