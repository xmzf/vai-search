import type { D1Like } from "../ai/limits.ts";
import { clientIp, json, requestSite, type RateLimit } from "./http.ts";
import { VERIFICATION_ACTION, VERIFICATION_REQUIRED } from "./search-protocol.ts";
const COOKIE = "__Host-vai-verified";
const PASS_SECONDS = 10 * 60;
const TOKEN_SECONDS = 5 * 60;
const BURST_WINDOW_SECONDS = 10;
/** Requests from one IP inside a 10-second bucket before a challenge is shown. */
export const BURST_LIMIT = 8;
const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const encoder = new TextEncoder();

interface VerificationEnv {
	TURNSTILE_SITE_KEY?: string;
	TURNSTILE_SECRET_KEY?: string;
	SEARCH_VERIFICATION_SECRET?: string;
	VERIFY_RATE_LIMIT: RateLimit;
	AI_LIMITS: D1Like;
}

function config(env: VerificationEnv) {
	const siteKey = env.TURNSTILE_SITE_KEY?.trim();
	const turnstileSecret = env.TURNSTILE_SECRET_KEY?.trim();
	const cookieSecret = env.SEARCH_VERIFICATION_SECRET?.trim();
	if (siteKey && siteKey !== "unset" && turnstileSecret && turnstileSecret !== "unset" && cookieSecret && cookieSecret.length >= 32) {
		return { siteKey, turnstileSecret, cookieSecret };
	}
}

function base64url(bytes: Uint8Array): string {
	return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function cookieKey(secret: string): Promise<CryptoKey> {
	return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

function proofMessage(request: Request, expires: string): Uint8Array<ArrayBuffer> {
	return encoder.encode(JSON.stringify(["vai-search-verification-v1", new URL(request.url).host, clientIp(request), expires]));
}

async function validPass(request: Request, secret: string, now: number): Promise<boolean> {
	const match = request.headers.get("cookie")?.match(/(?:^|;\s*)__Host-vai-verified=(\d{1,12})\.([a-zA-Z0-9_-]{43})(?:;|$)/);
	if (!match) return false;
	const expires = Number(match[1]);
	if (expires <= now || expires > now + PASS_SECONDS) return false;
	const mac = Uint8Array.from(atob(match[2]!.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));
	return crypto.subtle.verify("HMAC", await cookieKey(secret), mac, proofMessage(request, match[1]!));
}

const burstTables = new WeakMap<D1Like, Promise<unknown>>();

async function bumpBurst(db: D1Like, ip: string, now: number): Promise<number> {
	let ready = burstTables.get(db);
	if (!ready) {
		ready = db
			.prepare("CREATE TABLE IF NOT EXISTS search_burst (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires_at INTEGER NOT NULL)")
			.run()
			.catch((error: unknown) => {
				burstTables.delete(db);
				throw error;
			});
		burstTables.set(db, ready);
	}
	await ready;
	const digest = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(ip)))).slice(0, 22);
	const bucket = Math.floor(now / BURST_WINDOW_SECONDS);
	const key = `${digest}:${bucket}`;
	const expires = (bucket + 1) * BURST_WINDOW_SECONDS;
	const row = await db
		.prepare("INSERT INTO search_burst (key, count, expires_at) VALUES (?1, 1, ?2) ON CONFLICT(key) DO UPDATE SET count = count + 1 RETURNING count")
		.bind(key, expires)
		.first<{ count: number }>();
	const count = Number(row?.count ?? 1);
	if (count === 1) await db.prepare("DELETE FROM search_burst WHERE expires_at <= ?1").bind(now).run().catch(() => undefined);
	return count;
}

/**
 * A soft, short-burst check shared by every search category. Existing quotas
 * still apply. The burst counter is an atomic D1 row per IP hash and 10-second
 * bucket; the edge Rate Limiting binding is deliberately permissive and lets
 * bursts through, so it cannot gate a challenge on its own.
 */
export async function searchVerification(request: Request, env: VerificationEnv, now = Math.floor(Date.now() / 1_000)): Promise<Response | undefined> {
	const options = config(env);
	if (!options) return;
	if (await validPass(request, options.cookieSecret, now)) return;
	let count = 0;
	try {
		count = await bumpBurst(env.AI_LIMITS, clientIp(request), now);
	} catch {
		return;
	}
	if (count <= BURST_LIMIT) return;
	return json(403, { error: VERIFICATION_REQUIRED, siteKey: options.siteKey });
}

const replayTables = new WeakMap<D1Like, Promise<unknown>>();

async function redeem(db: D1Like, token: string, now: number): Promise<boolean> {
	let ready = replayTables.get(db);
	if (!ready) {
		ready = db.prepare("CREATE TABLE IF NOT EXISTS verification_tokens (digest TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)")
			.run().catch((error: unknown) => {
				replayTables.delete(db);
				throw error;
			});
		replayTables.set(db, ready);
	}
	await ready;
	const digest = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(token))));
	await db.prepare("DELETE FROM verification_tokens WHERE expires_at <= ?1").bind(now).run();
	// Siteverify's repeat detection is eventually consistent across Cloudflare locations.
	const row = await db.prepare("INSERT OR IGNORE INTO verification_tokens (digest, expires_at) VALUES (?1, ?2) RETURNING digest")
		.bind(digest, now + TOKEN_SECONDS).first();
	return row != null;
}

/** Redeems a Turnstile token once and gives this browser a short same-origin pass. */
export async function handleVerification(
	request: Request, env: VerificationEnv, fetchVerify = fetch, now = Math.floor(Date.now() / 1_000),
): Promise<Response> {
	if (request.method !== "POST") return json(405, { error: "method_not_allowed" }, { allow: "POST" });
	if (requestSite(request) !== "same-origin") return json(403, { error: "forbidden" });
	const options = config(env);
	if (!options) return json(503, { error: "verification_unavailable" });

	try {
		const { success } = await env.VERIFY_RATE_LIMIT.limit({ key: clientIp(request) });
		if (!success) return json(429, { error: "rate_limited" }, { "retry-after": "60" });
	} catch {
		return json(503, { error: "verification_unavailable" });
	}

	let token: unknown;
	try {
		const body = await request.json() as { token?: unknown } | null;
		token = body?.token;
	} catch {
		return json(400, { error: "bad_request" });
	}
	if (typeof token !== "string" || token.length === 0 || token.length > 2_048) return json(400, { error: "bad_request" });

	try {
		const response = await fetchVerify(VERIFY_URL, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ secret: options.turnstileSecret, response: token }),
			signal: AbortSignal.any([request.signal, AbortSignal.timeout(6_000)]),
		});
		if (!response.ok) return json(503, { error: "verification_unavailable" });
		const result = await response.json() as { success?: boolean; action?: string; hostname?: string };
		if (result.success !== true || result.action !== VERIFICATION_ACTION || result.hostname !== new URL(request.url).hostname) {
			return json(403, { error: "verification_failed" });
		}
		if (!(await redeem(env.AI_LIMITS, token, now))) return json(403, { error: "verification_failed" });

		const expires = String(now + PASS_SECONDS);
		const mac = await crypto.subtle.sign("HMAC", await cookieKey(options.cookieSecret), proofMessage(request, expires));
		const cookie = `${COOKIE}=${expires}.${base64url(new Uint8Array(mac))}; Max-Age=${PASS_SECONDS}; Path=/; HttpOnly; Secure; SameSite=Strict`;
		return new Response(null, { status: 204, headers: { "set-cookie": cookie, "cache-control": "no-store" } });
	} catch {
		return json(503, { error: "verification_unavailable" });
	}
}
