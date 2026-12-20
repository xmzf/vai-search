/** Test helpers: a stand-in for the network, restored after each test. */
import type { TestContext } from "node:test";
import type { RankedItem } from "../src/search/rank.ts";

export interface Call {
	url: URL;
	headers: Record<string, string>;
	init: RequestInit;
}

export type Responder = (url: URL, call: Call) => Response | Promise<Response>;

/**
 * Replaces `fetch` for the duration of one test. Every call is recorded and
 * answered by `responder`.
 */
export function mockFetch(t: TestContext, responder: Responder): Call[] {
	const calls: Call[] = [];
	const original = globalThis.fetch;
	globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
		const call: Call = { url, headers: Object.fromEntries(new Headers(init?.headers).entries()), init: init ?? {} };
		calls.push(call);
		return responder(url, call);
	}) as typeof fetch;
	t.after(() => {
		globalThis.fetch = original;
	});
	return calls;
}

/** A scored row as the pipeline builds it; a test sets only what it cares about. */
export function row(overrides: Partial<RankedItem> & { id: string }): RankedItem {
	return {
		source: "yahoo",
		kind: "web",
		title: "",
		url: `https://example.test/${overrides.id}`,
		snippet: "",
		ageHours: null,
		relevance: 0.5,
		ranked: true,
		freshness: 0.5,
		position: 1,
		engines: ["yahoo"],
		...overrides,
	};
}
