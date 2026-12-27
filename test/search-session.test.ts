import assert from "node:assert/strict";
import { test } from "node:test";
import type { LaneEvent } from "../src/pipeline.ts";
import type { SearchParams } from "../web/router.ts";
import { failedState, reduce, startState, visible } from "../web/search/session.ts";

const params: SearchParams = { q: "example", vertical: "all", window: "any", sources: [], page: 1, sort: "best" };
const lane: LaneEvent = {
	type: "lane", source: "bingimages", stale: 0, searchMs: 13, scoreMs: 2,
	items: [{
		id: "1", source: "bingimages", kind: "image", title: "Example", url: "https://example.com/image",
		snippet: "", ageHours: null, relevance: 0.9, ranked: true, freshness: 0, position: 1, engines: ["bingimages"],
	}],
};

test("empty lanes preserve existing rows and their placement, late progress cannot reopen a lane", () => {
	const first = reduce(startState(params), lane);
	const next = reduce(first, { ...lane, items: [] });
	assert.equal(next.items, first.items);
	assert.equal(next.placement, first.placement);
	assert.deepEqual(next.lanes.bingimages, { status: "done", count: 0 });
	const late = reduce(next, { type: "found", source: lane.source, count: 3, searchMs: 10 });
	assert.equal(late, next);
});

test("interrupted searches leave received rows available alongside the error", () => {
	const state = reduce(startState(params), lane);
	const result = failedState(state, { kind: "network", message: "" });
	assert.equal(result.ended, true);
	assert.equal(result.status, "error");
	assert.equal(result.failure?.kind, "network");
	assert.deepEqual(visible(result).leads, lane.items);
});

test("an interrupted optional overview cannot replace finished rows with an error or keep streaming", () => {
	const state = reduce(startState(params), lane);
	const done = reduce(state, { type: "done", totalMs: 35, more: true });
	const partial = reduce(done, {
		type: "ai_partial", mode: "overview", answer: { heading: "", summary: "First", sections: [], sources: [] },
	});
	const result = failedState(partial, { kind: "network", message: "" });
	assert.equal(result.ended, true);
	assert.equal(result.status, "done");
	assert.equal(result.failure, undefined);
	assert.equal(result.aiPartial, undefined);
	assert.equal(result.more, true);
	assert.equal(result.totalMs, 35);
	assert.deepEqual(visible(result).leads, lane.items);
});

test("a complete full answer survives a disconnect just before the timing event", () => {
	const state = reduce(startState({ ...params, vertical: "ai" }), {
		type: "ai", mode: "full",
		answer: {
			version: 1, prompt: params.q, mode: "full", heading: "Example", summary: "Complete",
			sections: [], sources: [], model: "example", generatedAt: 1,
		},
	});
	const result = failedState(state, { kind: "network", message: "" });
	assert.equal(result.ended, true);
	assert.equal(result.status, "done");
	assert.equal(result.ai?.answer, state.ai?.answer);
	assert.equal(result.failure, undefined);
});
