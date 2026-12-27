import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { suggestionUrl, watchSuggestions } from "../web/search/suggestions.ts";

test("suggestions use the trimmed query and language, and skip unsupported lengths", () => {
	assert.equal(suggestionUrl("   ", "en"), undefined);
	assert.equal(suggestionUrl("问".repeat(101), "zh-CN"), undefined);
	assert.ok(suggestionUrl("问".repeat(100), "zh-CN"));
	assert.equal(suggestionUrl("  C++ & C  ", "en"), suggestionUrl("C++ & C", "en"));
	assert.notEqual(suggestionUrl("同", "zh-CN"), suggestionUrl("同", "en"));
	assert.equal(suggestionUrl("C++ & C", "en"), "/api/suggest?q=C%2B%2B+%26+C&lang=en");
});

test("closing or composing cancels the debounce and drops late responses without caching them", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const url = suggestionUrl("输入法", "zh-CN")!;
	const received: string[][] = [];
	const receive = (list: string[]) => received.push(list);
	const request = t.mock.method(globalThis, "fetch", async () => Response.json({ suggestions: ["候选词"] }));
	const cancel = watchSuggestions(url, receive)!;
	t.mock.timers.tick(119);
	cancel();
	t.mock.timers.tick(120);
	assert.equal(request.mock.callCount(), 0);

	const stop = watchSuggestions(url, receive)!;
	t.mock.timers.tick(120);
	assert.equal(request.mock.callCount(), 1);
	stop();
	assert.equal(request.mock.calls[0]?.arguments[1]?.signal?.aborted, true);
	await setImmediate();
	assert.deepEqual(received, []);
	watchSuggestions(url, receive);
	t.mock.timers.tick(120);
	await setImmediate();
	assert.equal(request.mock.callCount(), 2);
	assert.deepEqual(received, [["候选词"]]);
});

test("only valid unique suggestions are cached and stale entries are refreshed", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const url = suggestionUrl("test", "en")!;
	const results: string[][] = [];
	const receive = (list: string[]) => results.push(list);
	const request = t.mock.method(globalThis, "fetch", async () => Response.json({
		suggestions: [false, " ", "a".repeat(301), " a ", "a", "b", "c", "d", "e", "f", "g", "h", "i"],
	}));
	watchSuggestions(url, receive);
	t.mock.timers.tick(120);
	await setImmediate();
	assert.deepEqual(results[0], ["a", "b", "c", "d", "e", "f", "g", "h"]);
	watchSuggestions(url, receive);
	assert.deepEqual(results[1], results[0]);
	assert.equal(request.mock.callCount(), 1);
	t.mock.timers.tick(300_000);
	watchSuggestions(url, receive);
	t.mock.timers.tick(120);
	await setImmediate();
	assert.equal(request.mock.callCount(), 2);
});

test("the suggestion cache evicts older queries before recently used ones", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const request = t.mock.method(globalThis, "fetch", async () => Response.json({ suggestions: ["ok"] }));
	const visit = async (index: number) => {
		watchSuggestions(suggestionUrl(`query ${index}`, "en")!, () => {});
		t.mock.timers.tick(120);
		await setImmediate();
	};
	for (let i = 0; i < 64; i++) await visit(i);
	await visit(0);
	await visit(64);
	await visit(0);
	assert.equal(request.mock.callCount(), 65);
	await visit(1);
	assert.equal(request.mock.callCount(), 66);
});
