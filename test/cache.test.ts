import assert from "node:assert/strict";
import { test } from "node:test";
import { hashKey, memoryLaneCache, once } from "../src/search/cache.ts";

test("the memory cache stores by key and forgets after its time", async () => {
	const cache = memoryLaneCache();
	await cache.put("a", "one", 60);
	await cache.put("b", "two", 0);
	assert.equal(await cache.get("a"), "one");
	await new Promise((resolve) => setTimeout(resolve, 5));
	assert.equal(await cache.get("b"), null);
	assert.equal(await cache.get("missing"), null);
});

test("once shares one run of the work between callers that arrive together", async () => {
	let runs = 0;
	const work = () =>
		new Promise<number>((resolve) => {
			runs += 1;
			setTimeout(() => resolve(runs), 5);
		});
	const results = await Promise.all([once("k", work), once("k", work), once("k", work)]);
	assert.deepEqual(results, [1, 1, 1]);
	// After it settles, a later caller starts fresh.
	assert.equal(await once("k", work), 2);
	assert.equal(runs, 2);
});

test("a failure is handed to every waiter and not remembered", async () => {
	const fail = async () => {
		throw new Error("engine down");
	};
	await assert.rejects(once("f", fail), /engine down/);
	await assert.rejects(once("f", fail), /engine down/);
	let ok = false;
	await once("f", async () => {
		ok = true;
	});
	assert.equal(ok, true);
});

test("hashKey is stable and differs for different keys", () => {
	assert.equal(hashKey("v1|direct:yahoo|en"), hashKey("v1|direct:yahoo|en"));
	assert.notEqual(hashKey("v1|direct:yahoo|en"), hashKey("v1|direct:yahoo|zh-CN"));
	assert.match(hashKey("anything"), /^[0-9a-z]{7,}[0-9a-z]+$/);
});
