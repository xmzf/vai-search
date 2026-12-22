import assert from "node:assert/strict";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { test, type TestContext } from "node:test";
import type { D1Like, D1PreparedLike } from "../src/ai/limits.ts";
import { limitAuxiliary } from "../src/api/http.ts";
import { VERIFICATION_ACTION, VERIFICATION_REQUIRED } from "../src/api/search-protocol.ts";
import { handleVerification, searchVerification } from "../src/api/verification.ts";

const host = "search.test";
const origin = `https://${host}`;
const ip = "203.0.113.15";
const now = 1_800_000_000;

function database(t: TestContext): D1Like {
	const db = new DatabaseSync(":memory:");
	t.after(() => db.close());
	return {
		prepare(query) {
			const statement = db.prepare(query.replace(/\?\d+/g, "?"));
			let values: SQLInputValue[] = [];
			const prepared: D1PreparedLike = {
				bind(...args) { values = args as SQLInputValue[]; return prepared; },
				async first<T>() { return (statement.get(...values) ?? null) as T | null; },
				async run() { return statement.run(...values); },
			};
			return prepared;
		},
	};
}

function settings(t: TestContext) {
	return {
		TURNSTILE_SITE_KEY: "widget-test",
		TURNSTILE_SECRET_KEY: "secret-test",
		SEARCH_VERIFICATION_SECRET: "unit-test-signing-material-only-1234",
		VERIFY_RATE_LIMIT: { limit: async () => ({ success: true }) },
		AI_LIMITS: database(t),
	};
}

function request(path: string, init: HeadersInit = {}, body?: unknown): Request {
	const headers = new Headers({ origin, "cf-connecting-ip": ip });
	new Headers(init).forEach((value, name) => headers.set(name, value));
	return new Request(origin + path, { headers, method: "POST", ...(body ? { body: JSON.stringify(body) } : {}) });
}

const accepted = async () => Response.json({ success: true, action: VERIFICATION_ACTION, hostname: host });

test("ordinary requests and deployments without a widget do not return a challenge", async (t) => {
	const env = settings(t);
	assert.equal(await searchVerification(request("/api/search"), env, now), undefined);
	assert.equal(await searchVerification(request("/api/search"), { ...env, TURNSTILE_SECRET_KEY: "unset" }, now), undefined);
	const broken = { ...env, AI_LIMITS: { prepare() { throw new Error("database unavailable"); } } };
	assert.equal(await searchVerification(request("/api/search"), broken, now), undefined);
});

test("search bursts require a short server-verified pass across search categories", async (t) => {
	const env = settings(t);
	for (let i = 0; i < 8; i += 1) {
		assert.equal(await searchVerification(request("/api/search", {}, { q: "paper", v: "web" }), env, now), undefined);
	}
	const first = await searchVerification(request("/api/search", {}, { q: "paper", v: "web" }), env, now);
	assert.equal(first?.status, 403);
	assert.equal(first?.headers.get("cache-control"), "no-store");
	assert.deepEqual(await first?.json(), { error: VERIFICATION_REQUIRED, siteKey: env.TURNSTILE_SITE_KEY });

	const passed = await handleVerification(request("/api/verify", {}, { token: "challenge-token" }), env, accepted, now);
	assert.equal(passed.status, 204);
	const setCookie = passed.headers.get("set-cookie")!;
	assert.match(setCookie, /^__Host-vai-verified=/);
	assert.match(setCookie, /Max-Age=600; Path=\/; HttpOnly; Secure; SameSite=Strict/);
	const cookie = setCookie.split(";")[0]!;
	for (const category of ["web", "images", "videos", "news", "scholar", "code", "ai"]) {
		assert.equal(await searchVerification(request("/api/search", { cookie }, { q: "paper", v: category }), env, now + 30), undefined);
	}
	// A forged/expired pass does not skip the challenge during a burst.
	assert.equal((await searchVerification(request("/api/search", { cookie: cookie.replace(/\d+\./, `${now + 599}.`) }), env, now))?.status, 403);

	// The same pass is bound to the address that earned it.
	const otherIp = "203.0.113.16";
	const other = () => request("/api/search", { "cf-connecting-ip": otherIp });
	for (let i = 0; i < 8; i += 1) assert.equal(await searchVerification(other(), env, now + 30), undefined);
	assert.equal((await searchVerification(request("/api/search", { cookie, "cf-connecting-ip": otherIp }), env, now + 30))?.status, 403);

	// Ten minutes later the pass has expired and the burst guard applies again.
	const later = now + 600;
	for (let i = 0; i < 8; i += 1) assert.equal(await searchVerification(request("/api/search"), env, later), undefined);
	assert.equal((await searchVerification(request("/api/search", { cookie }), env, later))?.status, 403);
});

test("verification rejects cross-origin, mismatched, and already-redeemed tokens", async (t) => {
	const env = settings(t);
	const req = () => request("/api/verify", {}, { token: "a-token" });
	const foreign = request("/api/verify", { origin: "https://other.test" }, { token: "a-token" });
	assert.equal((await handleVerification(foreign, env, async () => assert.fail("unexpected verification"), now)).status, 403);
	const badHost = async () => Response.json({ success: true, action: VERIFICATION_ACTION, hostname: "other.test" });
	const badAction = async () => Response.json({ success: true, action: "other", hostname: host });
	const badToken = async () => Response.json({ success: false });
	for (const result of [badHost, badAction, badToken]) {
		const rejected = await handleVerification(req(), env, result, now);
		assert.equal(rejected.status, 403);
		assert.equal(rejected.headers.get("set-cookie"), null);
	}
	const unavailable = async () => { throw new Error("timed out"); };
	assert.equal((await handleVerification(req(), env, unavailable, now)).status, 503);
	const responses = await Promise.all([handleVerification(req(), env, accepted, now), handleVerification(req(), env, accepted, now)]);
	assert.deepEqual(responses.map((response) => response.status).sort(), [204, 403]);
});

test("auxiliary limits use independent endpoint buckets and suppress cacheable errors", async () => {
	const keys: string[] = [];
	const limiter = { limit: async ({ key }: { key: string }) => { keys.push(key); return { success: false }; } };
	for (const endpoint of ["suggest", "image", "favicon"]) {
		const res = await limitAuxiliary(request(`/api/${endpoint}`), limiter, endpoint);
		assert.equal(res?.status, 429);
		assert.equal(res?.headers.get("cache-control"), "no-store");
	}
	assert.deepEqual(keys, [`suggest:${ip}`, `image:${ip}`, `favicon:${ip}`]);
});
