import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeItems } from "../src/search/merge.ts";
import { canonicalUrl, clusterInOrder, clusterItems, compareItems, titleKey } from "../src/search/rank.ts";
import { EMPTY_PLACEMENT, place } from "../src/search/stable-order.ts";
import { row } from "./helpers.ts";

test("compareItems: scored rows first, then on-topic score, then agreement, then engine rank", () => {
	const scored = row({ id: "a", relevance: 0.6, position: 3 });
	const better = row({ id: "b", relevance: 0.9, position: 9 });
	const agreed = row({ id: "c", relevance: 0.9, position: 9, engines: ["x", "y"] });
	const unscored = row({ id: "d", relevance: 1, ranked: false, position: 1 });

	assert.deepEqual([unscored, better, scored, agreed].sort((x, y) => compareItems(x, y, "best")).map((item) => item.id), ["c", "b", "a", "d"]);
	assert.ok(compareItems(agreed, better, "best") < 0);
	assert.ok(compareItems(row({ id: "p", position: 2 }), row({ id: "q", position: 5 }), "best") < 0);
});

test("compareItems in newest mode puts the known, younger date first and unknown age last", () => {
	const old = row({ id: "old", ageHours: 100, relevance: 1 });
	const fresh = row({ id: "fresh", ageHours: 2, relevance: 0.2 });
	const undated = row({ id: "undated", ageHours: null, relevance: 1 });
	assert.deepEqual([old, undated, fresh].sort((x, y) => compareItems(x, y, "newest")).map((item) => item.id), ["fresh", "old", "undated"]);
	assert.deepEqual([old, fresh].sort((x, y) => compareItems(x, y, "best")).map((item) => item.id), ["old", "fresh"]);
});

test("titleKey and canonicalUrl see through decoration and tracking", () => {
	assert.equal(titleKey("Rate Limiting - Stack Overflow"), "rate limiting");
	assert.equal(titleKey("Tokio: r/rust"), "tokio");
	assert.equal(canonicalUrl("https://www.example.test/a/?utm_source=x&id=7#top"), "example.test/a?id=7");
	assert.equal(canonicalUrl("https://twitter.com/name"), "x.com/name");
	assert.equal(canonicalUrl("not a url"), "not a url");
});

test("canonicalUrl sorts identifying names without conflating escaped values, repeated values or ports", () => {
	const base = "https://example.test/view";
	assert.equal(canonicalUrl(base + "?v=2&id=1&utm_source=test"), canonicalUrl(base + "?id=1&v=2"));
	assert.notEqual(canonicalUrl(base + "?id=1%26v%3D2"), canonicalUrl(base + "?id=1&v=2"));
	assert.notEqual(canonicalUrl(base + "?id=a&id=b"), canonicalUrl(base + "?id=b&id=a"));
	assert.notEqual(canonicalUrl(base), canonicalUrl("https://example.test:8000/view"));
});

test("clusterInOrder remembers alternate URLs introduced by title matches", () => {
	const first = row({ id: "first", title: "The same story", url: "https://example.test/article" });
	const mirror = row({ id: "mirror", title: first.title, url: "https://mirror.test/article" });
	const extra = row({ ...mirror, id: "extra", title: "Alternate headline" });
	assert.deepEqual(clusterInOrder([first, mirror, extra]), [{ lead: first, others: [mirror, extra] }]);
});

test("clusterItems folds the same story from several engines into one lead", () => {
	const lead = row({ id: "lead", title: "Tokio async runtime", url: "https://tokio.rs/", relevance: 0.9, engines: ["yahoo"] });
	const same = row({ id: "same", title: "Tokio async runtime - Reddit", url: "https://tokio.rs/?utm_medium=rss", relevance: 0.7, engines: ["brave"] });
	const distinct = row({ id: "distinct", title: "Async Rust book", url: "https://rust-lang.github.io/async-book/", relevance: 0.6 });
	const imageA = row({ id: "image-a", kind: "image", title: "Cat", url: "https://img.test/cat.jpg" });
	const imageB = row({ id: "image-b", kind: "image", title: "Cat", url: "https://img.test/other-cat.jpg" });

	const clusters = clusterItems([distinct, same, lead, imageA, imageB]);
	assert.deepEqual(
		clusters.map((cluster) => [cluster.lead.id, cluster.others.map((item) => item.id)]),
		[
			["lead", ["same"]],
			["distinct", []],
			["image-a", []],
			["image-b", []],
		],
	);
});

test("mergeItems folds a repeated URL: engines unioned, best relevance and rank kept, the dated row supplies the date", () => {
	const first = row({ id: "first", url: "https://tokio.rs/", relevance: 0.5, position: 4, engines: ["duckduckgo"], snippet: "short" });
	const second = row({
		id: "second",
		url: "https://tokio.rs/",
		relevance: 0.8,
		ranked: true,
		position: 2,
		engines: ["yahoo"],
		snippet: "a longer and more informative snippet",
		publishedDate: "2026-12-01",
		ageHours: 400,
		freshness: 0.1,
		icon: "data:image/png;base64,AA",
	});
	const separate = row({ id: "separate", url: "https://example.test/x" });

	const merged = mergeItems([first, separate], [second, separate]);
	assert.equal(merged.length, 2);
	const fold = merged[0]!;
	assert.equal(fold.id, "first");
	assert.deepEqual([...fold.engines].sort(), ["duckduckgo", "yahoo"]);
	assert.equal(fold.relevance, 0.8);
	assert.equal(fold.position, 2);
	assert.equal(fold.publishedDate, "2026-12-01");
	assert.equal(fold.ageHours, 400);
	assert.equal(fold.snippet, "a longer and more informative snippet");
	assert.equal(fold.icon, "data:image/png;base64,AA");
});

test("mergeItems preserves metadata from either lane and keeps the first navigation URL intact", () => {
	const url = "https://example.test/view?v=2&id=a&id=b";
	const article = row({ id: "article", url, snippet: "A detailed story", publishedDate: "2026-01-01", ageHours: null, author: null });
	const thumbnail = row({ id: "thumbnail", url: "https://example.test/view?id=a&id=b&v=2", snippet: "", ageHours: null, author: "Sam", width: 480 });
	for (const [first, second] of [[article, thumbnail], [thumbnail, article]] as const) {
		const merged = mergeItems([first], [second]);
		assert.equal(merged.length, 1);
		assert.equal(merged[0]!.id, first.id);
		assert.equal(merged[0]!.url, first.url);
		assert.equal(merged[0]!.publishedDate, article.publishedDate);
		assert.equal(merged[0]!.snippet, article.snippet);
		assert.equal(merged[0]!.author, thumbnail.author);
		assert.equal(merged[0]!.width, thumbnail.width);
	}
	assert.equal(mergeItems([article, thumbnail], [thumbnail]).length, 1);
	assert.equal(article.author, null);
});

test("mergeItems separates a gallery page and its distinct images while folding duplicate files", () => {
	const url = "https://example.test/gallery";
	const title = "Gallery";
	const page = row({ id: "page", title, url });
	const a = row({ id: "a", kind: "image", title, url, media: "https://example.test/photo?file=a", engines: ["a"] });
	const b = row({ id: "b", kind: "image", title, url, media: "https://example.test/photo?file=b" });
	const copy = { ...a, id: "copy", media: a.media + "&utm_medium=test", engines: ["b"] };
	const merged = mergeItems([a, page], [b, copy]);
	assert.deepEqual(merged.map((item) => item.id), ["a", "page", "b"]);
	assert.deepEqual(merged[0]!.engines, ["a", "b"]);
	assert.deepEqual(clusterInOrder(merged).map((cluster) => cluster.lead.id), ["a", "page", "b"]);
});

test("place keeps rows the reader has seen where they are and inserts newly scored rows by score", () => {
	const a = row({ id: "a", relevance: 0.9 });
	const b = row({ id: "b", relevance: 0.5 });
	const before = place(EMPTY_PLACEMENT, [a, b], "best", false);
	assert.deepEqual(before.order, ["a", "b"]);

	// A row that arrived unscored waits at the bottom...
	const fresh = row({ id: "fresh", relevance: 0, ranked: false });
	const waiting = place(before, [a, b, fresh], "best", false);
	assert.deepEqual(waiting.order, ["a", "b", "fresh"]);

	// ...and moves up once scored, without disturbing the rows already placed.
	const scored = { ...fresh, relevance: 0.7, ranked: true };
	const after = place(waiting, [a, b, scored], "best", false);
	assert.deepEqual(after.order, ["a", "fresh", "b"]);

	const newest = place(after, [a, b, { ...scored, ageHours: 1 }], "newest", true);
	assert.deepEqual(newest.order, ["fresh", "a", "b"]);
	assert.equal(newest.placed.has("fresh"), true);
});

test("place can score rows again after removal or temporary loss of a score", () => {
	const a = row({ id: "a", relevance: 0.8 });
	const b = row({ id: "b", relevance: 0.5 });
	const before = place(EMPTY_PLACEMENT, [a, b], "best", false);
	for (const batch of [[b], [b, { ...a, ranked: false }]]) {
		const interim = place(before, batch, "best", false);
		assert.equal(interim.placed.has("a"), false);
		assert.deepEqual(place(interim, [b, a], "best", false).order, ["a", "b"]);
	}
	assert.deepEqual(before.order, ["a", "b"]);
	assert.equal(before.placed.has("a"), true);
});

test("place merges a fresh batch stably and leaves pending rows in arrival order across mode changes", () => {
	const a = row({ id: "a", relevance: 0.8, position: 1 });
	const b = row({ id: "b", relevance: 0.5 });
	const before = place(EMPTY_PLACEMENT, [a, b], "best", false);
	const pending = [row({ id: "x", ranked: false, ageHours: 50 }), row({ id: "y", ranked: false, ageHours: 1 })];
	const rows = [{ ...a, id: "tie" }, { ...a, id: "high", relevance: 1 }, b, a, { ...a, id: "low", relevance: 0.1 }, ...pending];
	const next = place(before, rows, "best", false);
	assert.deepEqual(next.order, ["high", "a", "tie", "b", "low", "x", "y"]);
	assert.deepEqual(place(next, rows, "newest", true).order.slice(-2), ["x", "y"]);
});
