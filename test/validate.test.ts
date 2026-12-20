import assert from "node:assert/strict";
import { test } from "node:test";
import { ValidationError, validateSearchRequest } from "../src/api/validate.ts";

test("a minimal request passes with the query trimmed", () => {
	assert.deepEqual(validateSearchRequest({ q: "  tokio  " }), { q: "tokio" });
});

test("every optional field is checked and kept", () => {
	assert.deepEqual(validateSearchRequest({ q: "tokio", v: "web", w: "week", s: ["yahoo", "brave", "yahoo", "bogus", 7], page: 2, safe: 1, lang: "zh-CN", m: "jev" }), {
		q: "tokio",
		m: "jev",
		vertical: "web",
		w: "week",
		s: ["yahoo", "brave"],
		page: 2,
		safe: 1,
		lang: "zh-CN",
	});
});

test("the query must be a non-empty string of bounded length", () => {
	for (const q of [undefined, 42, "", "   ", "x".repeat(301)]) {
		assert.throws(() => validateSearchRequest({ q }), ValidationError, String(q));
	}
	assert.throws(() => validateSearchRequest(null), ValidationError);
	assert.throws(() => validateSearchRequest("tokio"), ValidationError);
});

test("unknown tabs, windows, pages and safety levels are rejected", () => {
	assert.throws(() => validateSearchRequest({ q: "a", v: "shopping" }), /v must be/);
	assert.throws(() => validateSearchRequest({ q: "a", w: "hour" }), /w must be/);
	assert.throws(() => validateSearchRequest({ q: "a", page: 0 }), /page must be/);
	assert.throws(() => validateSearchRequest({ q: "a", page: 1.5 }), /page must be/);
	assert.throws(() => validateSearchRequest({ q: "a", page: 6 }), /page must be/);
	assert.throws(() => validateSearchRequest({ q: "a", safe: 3 }), /safe must be/);
	assert.throws(() => validateSearchRequest({ q: "a", s: "yahoo" }), /s must be/);
	assert.throws(() => validateSearchRequest({ q: "a", s: Array(30).fill("yahoo") }), /s must contain/);
});

test("fields with the wrong shape are dropped rather than trusted", () => {
	// An unknown tab is an error, but a language that is not shaped like a tag is simply ignored.
	assert.deepEqual(validateSearchRequest({ q: "a", lang: "en<script>" }), { q: "a" });
	assert.deepEqual(validateSearchRequest({ q: "a", s: [] }), { q: "a" });
	assert.deepEqual(validateSearchRequest({ q: "a", s: ["nope"] }), { q: "a" });
	assert.throws(() => validateSearchRequest({ q: "a", m: "" }), /m must be/);
});
