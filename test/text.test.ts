import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeEntities, hostOf, normalizeDate, normalizeWhitespace, parseDuration, parseResolution, stripTags, tidyUrl, truncate } from "../src/search/text.ts";
import { queryLanguage } from "../src/search/language.ts";

test("decodeEntities resolves named and numeric entities", () => {
	assert.equal(decodeEntities("Tom &amp; Jerry &lt;3 &#169; &#x1F600; &bogus;"), "Tom & Jerry <3 © 😀 &bogus;");
	assert.equal(decodeEntities("&#x110000;"), "");
});

test("stripTags leaves readable text: inline tags vanish, block tags become a space", () => {
	assert.equal(stripTags("<b>Rate</b> limiting<script>alert(1)</script><style>p{}</style> &amp; more"), "Rate limiting & more");
	assert.equal(stripTags("limits in your <b>Worker</b>."), "limits in your Worker.");
	assert.equal(stripTags("<p>First paragraph</p><p>Second</p>"), "First paragraph Second");
	assert.equal(normalizeWhitespace("  a\n\t b  "), "a b");
});

test("normalizeDate keeps day precision and rejects nonsense", () => {
	assert.equal(normalizeDate("2026-11-12"), "2026-11-12");
	assert.equal(normalizeDate("2026-11-12T00:00:00Z"), "2026-11-12");
	assert.equal(normalizeDate("2026-11-12 08:30:00"), "2026-11-12T08:30:00Z");
	assert.equal(normalizeDate(new Date(0)), "1970-01-01T00:00:00Z");
	assert.equal(normalizeDate("not a date"), null);
	assert.equal(normalizeDate(undefined), null);
});

test("durations and resolutions parse or come back null", () => {
	assert.equal(parseDuration("1:05:08"), 3908);
	assert.equal(parseDuration("42"), 42);
	assert.equal(parseDuration("n/a"), null);
	assert.deepEqual(parseResolution("1600×914"), { width: 1600, height: 914 });
	assert.equal(parseResolution("small"), null);
});

test("hostOf strips www, tidyUrl drops tracking, truncate cuts on a word", () => {
	assert.equal(hostOf("https://www.Example.com/path?q=1"), "example.com");
	assert.equal(hostOf("not a url"), "");
	assert.equal(tidyUrl("https://e.test/a?utm_source=x&id=7#top"), "https://e.test/a?id=7");
	assert.equal(truncate("short", 10), "short");
	assert.equal(truncate("one two three four five", 14), "one two three…");
});

test("queryLanguage follows the script of the query", () => {
	assert.deepEqual(queryLanguage("异步 运行时"), { tag: "zh-CN", cjk: true });
	assert.equal(queryLanguage("非同期ランタイム").tag, "ja");
	assert.equal(queryLanguage("비동기").tag, "ko");
	assert.equal(queryLanguage("async runtime").tag, "en");
	assert.equal(queryLanguage("асинхронный").tag, "ru");
	assert.equal(queryLanguage("غير متزامن").tag, "ar");
});
