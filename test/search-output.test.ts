import assert from "node:assert/strict";
import { test } from "node:test";
import { searchStream } from "../src/api/search-stream.ts";

const done = { type: "done", totalMs: 25 } as const;
const overview = { type: "ai", mode: "overview", reason: "insufficient" } as const;
const failure = '{"type":"error","message":"Search failed"}\n';
const decoder = new TextDecoder();

function gate() {
	let open!: () => void;
	const promise = new Promise<void>((resolve) => { open = resolve; });
	return { promise, open };
}

test("the reader drives generation one event at a time, including the optional overview", async () => {
	const request = new AbortController();
	const deadline = new AbortController();
	let steps = 0;
	const reader = searchStream(request.signal, deadline.signal, async function* () {
		steps++;
		yield done;
		steps++;
		yield overview;
		steps++;
	}).getReader();
	await Promise.resolve();
	assert.equal(steps, 0);
	assert.equal(decoder.decode((await reader.read()).value), `${JSON.stringify(done)}\n`);
	await Promise.resolve();
	assert.equal(steps, 1);
	assert.equal(decoder.decode((await reader.read()).value), `${JSON.stringify(overview)}\n`);
	assert.equal(steps, 2);
	assert.equal((await reader.read()).done, true);
	assert.equal(steps, 3);
	deadline.abort();
	assert.equal((await reader.read()).done, true);
});

test("reader cancellation closes a suspended generator and aborts its work", async () => {
	const stopped = gate();
	let upstream: AbortSignal | undefined;
	const reader = searchStream(new AbortController().signal, new AbortController().signal, async function* (signal) {
		upstream = signal;
		try {
			yield done;
			assert.fail("cancel must not advance the generator");
		} finally {
			stopped.open();
		}
	}).getReader();
	await reader.read();
	await reader.cancel();
	await stopped.promise;
	assert.equal(upstream?.aborted, true);
});

test("request cancellation interrupts a pending pull silently", async () => {
	const request = new AbortController();
	const entered = gate();
	const reader = searchStream(request.signal, new AbortController().signal, async function* (signal) {
		entered.open();
		await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
		throw new Error("upstream interrupted");
	}).getReader();
	const row = reader.read();
	await entered.promise;
	request.abort();
	assert.equal((await row).done, true);
});

test("a request cancelled before the first read never starts the pipeline", async () => {
	const request = new AbortController();
	request.abort();
	let started = false;
	const stream = searchStream(request.signal, new AbortController().signal, async function* () {
		started = true;
		yield done;
	});
	assert.equal(await new Response(stream).text(), "");
	assert.equal(started, false);
});

test("a deadline closes the output even if a source ignores cancellation", async () => {
	const deadline = new AbortController();
	const entered = gate();
	const release = gate();
	const stopped = gate();
	const reader = searchStream(new AbortController().signal, deadline.signal, async function* () {
		try {
			entered.open();
			await release.promise;
			yield done;
		} finally {
			stopped.open();
		}
	}).getReader();
	const row = reader.read();
	await entered.promise;
	deadline.abort();
	assert.equal(decoder.decode((await row).value), failure);
	assert.equal((await reader.read()).done, true);
	release.open();
	await stopped.promise;
});

test("upstream exceptions produce one generic NDJSON error without implementation details", async () => {
	const stream = searchStream(new AbortController().signal, new AbortController().signal, async function* () {
		yield done;
		throw new Error("upstream implementation details");
	});
	assert.equal(await new Response(stream).text(), `${JSON.stringify(done)}\n${failure}`);
});
