import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { AI_ANSWER_VERSION, AI_PROMPT_VERSION } from "../src/ai/answer.ts";
import {
	appendTurn, clearConversations, conversations, deleteConversation, historyEnabled,
	readConversation, saveConversation, setHistoryEnabled, type SavedTurn,
} from "../web/search/ai-history.ts";

function mockStorage(t: TestContext) {
	const entries = new Map<string, string>();
	const localStorage = {
		get length() { return entries.size; },
		key: (index: number) => Array.from(entries.keys())[index] ?? null,
		getItem: (key: string) => entries.get(key) ?? null,
		setItem: (key: string, value: string) => entries.set(key, value),
		removeItem: (key: string) => entries.delete(key),
	};
	Object.defineProperty(globalThis, "window", { configurable: true, value: { localStorage } });
	t.after(() => { Reflect.deleteProperty(globalThis, "window"); });
}

function save(scope: string, id: string, question: string) {
	return saveConversation(scope, id, { q: question, vertical: "ai", page: 1, sources: [], window: "any", sort: "best" }, turn(question));
}

function turn(question: string): SavedTurn {
	return {
		id: crypto.randomUUID(), question,
		answer: {
			version: AI_ANSWER_VERSION, prompt: AI_PROMPT_VERSION, mode: "full", heading: "Title",
			summary: "Answer", sections: [], sources: [], model: "test", generatedAt: Date.now(),
		},
	};
}

test("guest history and each account isolate reads, writes, deletion and preferences", async (t) => {
	mockStorage(t);
	const id = crypto.randomUUID();
	await save("guest", id, "Guest");
	await save("alice", id, "Alice");
	await save("bob", id, "Bob");
	assert.equal(readConversation("guest", "alice:" + id), undefined);
	assert.equal(await save("guest", "alice:" + id, "Cross-scope write"), false);
	await deleteConversation("guest", "alice:" + id);
	await appendTurn("alice", id, turn("Follow up"));
	assert.deepEqual(conversations("guest").map((chat) => chat.params.q), ["Guest"]);
	await clearConversations("guest");
	assert.equal(conversations("guest").length, 0);
	assert.deepEqual(readConversation("alice", id)?.turns.map((entry) => entry.question), ["Alice", "Follow up"]);
	assert.deepEqual(readConversation("bob", id)?.turns.map((entry) => entry.question), ["Bob"]);
	setHistoryEnabled("alice", false);
	assert.equal(await save("alice", crypto.randomUUID(), "Disabled"), false);
	assert.equal(historyEnabled("guest"), true);
	assert.equal(historyEnabled("bob"), true);
	await clearConversations("alice");
	assert.equal(conversations("bob").length, 1);
});

test("a delayed reply cannot restore a deleted chat or bypass opt-out", async (t) => {
	mockStorage(t);
	const id = crypto.randomUUID();
	await save("alice", id, "First");
	setHistoryEnabled("alice", false);
	await appendTurn("alice", id, turn("Private"));
	assert.equal(readConversation("alice", id)?.turns.length, 1);
	setHistoryEnabled("alice", true);
	await deleteConversation("alice", id);
	await appendTurn("alice", id, turn("Late"));
	assert.equal(readConversation("alice", id), undefined);
});
