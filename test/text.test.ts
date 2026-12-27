import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeEntities, hostOf, normalizeDate, normalizeWhitespace, parseDuration, parseLooseDate, parseResolution, parseTidyUrl, stripTags, tidyUrl, truncate } from "../src/search/text.ts";
import { queryLanguage } from "../src/search/language.ts";

test("decodeEntities resolves named and numeric entities", () => {
	assert.equal(decodeEntities("Tom &amp; Jerry &lt;3 &#169; &#x1F600; &bogus;"), "Tom & Jerry <3 © 😀 &bogus;");
	assert.equal(decodeEntities("&#x110000;"), "");
	assert.equal(decodeEntities("&#38;amp; &#x26;#169; &constructor;"), "&amp; &#169; &constructor;");
	assert.equal(decodeEntities("a&#xD800;b&#56320;c"), "abc");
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
	assert.equal(normalizeDate(new Date(Number.NaN)), null);
	assert.equal(normalizeDate("2024-02-29"), "2024-02-29");
	assert.equal(normalizeDate("2025-02-29"), null);
	assert.equal(normalizeDate("2025-02-30T00:00:00Z"), null);
	assert.equal(normalizeDate("2024-02-29T23:59:00-01:00"), "2024-03-01T00:59:00Z");
	assert.equal(parseLooseDate("Apr 31, 2026"), null);
	assert.equal(parseLooseDate("9999999999999 years ago"), null);
	assert.equal(parseLooseDate("3 hours ago", Date.UTC(2026, 0, 1, 3)), "2026-01-01T00:00:00Z");
});

test("durations and resolutions parse or come back null", () => {
	assert.equal(parseDuration("1:05:08"), 3908);
	assert.equal(parseDuration("42"), 42);
	assert.equal(parseDuration("n/a"), null);
	assert.equal(parseDuration("85:05"), 5105);
	for (const value of ["-5", "42px", "1:62", "1:01:00:00", "99999999999999999"]) assert.equal(parseDuration(value), null);
	assert.deepEqual(parseResolution("1600×914"), { width: 1600, height: 914 });
	assert.equal(parseResolution("small"), null);
});

test("hostOf strips www, tidyUrl drops tracking, truncate cuts on a word", () => {
	assert.equal(hostOf("https://www.Example.com/path?q=1"), "example.com");
	assert.equal(hostOf("not a url"), "");
	assert.equal(tidyUrl("https://e.test/a?utm_source=x&id=7#top"), "https://e.test/a?id=7");
	const parsed = parseTidyUrl("https://www.e.test/a?x=2&utm_source=x&id=b&id=a#top");
	assert.ok(parsed);
	assert.equal(hostOf(parsed), "e.test");
	assert.equal(parsed.href, "https://www.e.test/a?x=2&id=b&id=a");
	assert.equal(parseTidyUrl("bad url"), undefined);
	assert.equal(tidyUrl("bad url"), "bad url");
	assert.equal(truncate("short", 10), "short");
	assert.equal(truncate("one two three four five", 14), "one two three…");
	assert.equal(truncate("🔍搜索", 1), "…");
	assert.equal(truncate("🔍搜索", 2), "🔍…");
});

test("queryLanguage follows the script of the query", () => {
	assert.deepEqual(queryLanguage("异步 运行时"), { tag: "zh-CN", cjk: true });
	assert.equal(queryLanguage("非同期ランタイム").tag, "ja");
	assert.equal(queryLanguage("비동기").tag, "ko");
	assert.equal(queryLanguage("async runtime").tag, "en");
	assert.equal(queryLanguage("асинхронный").tag, "ru");
	assert.equal(queryLanguage("غير متزامن").tag, "ar");
});
