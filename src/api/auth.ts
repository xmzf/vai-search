/**
 * Sign-in through 热土引擎's unified identity (REngine).
 *
 * Flow (authorization-code mode, TE=true):
 *   1. GET /auth/login  -> fetch a 10-minute login key for this software, set a
 *      random CSRF state cookie, redirect to authlogin.rengine.top.
 *   2. GET /auth/callback -> check state, exchange the one-time code for a user
 *      access token server-side, read the user, and set a signed HttpOnly
 *      session cookie. The user token never reaches the browser.
 *   3. GET /api/me      -> the page asks who is signed in.
 *   4. POST /auth/logout -> clears the session cookie.
 *
 * The software token lives in the RENGINE_TOKEN Worker secret and is never sent
 * to the browser. The session cookie is HMAC-signed with a key derived from it.
 */
import { env } from "cloudflare:workers";
import { json, requestSite } from "./http.ts";

const RENGINE_API = "https://api.rengine.top";
const RENGINE_AUTH = "https://authlogin.rengine.top/";
const USER_AGENT = "vai-search/1.0";

const SESSION_COOKIE = "vai_session";
const STATE_COOKIE = "vai_auth_state";
const NEXT_COOKIE = "vai_auth_next";
const SESSION_TTL_SECONDS = 30 * 24 * 3600;
const FLOW_TTL_SECONDS = 600;

export interface SessionUser {
	sub: string;
	name: string;
	email: string;
}

interface SessionPayload extends SessionUser {
	exp: number;
}

function softwareToken(): string {
	const value = (env as unknown as Record<string, unknown>).RENGINE_TOKEN;
	return typeof value === "string" ? value.trim() : "";
}

function cookieValue(request: Request, name: string): string | undefined {
	const header = request.headers.get("cookie");
	if (!header) return undefined;
	for (const part of header.split(";")) {
		const index = part.indexOf("=");
		if (index < 0) continue;
		if (part.slice(0, index).trim() !== name) continue;
		const raw = part.slice(index + 1).trim();
		try {
			return decodeURIComponent(raw);
		} catch {
			return raw;
		}
	}
	return undefined;
}

function cookieLine(name: string, value: string, options: { maxAge: number; path?: string; secure: boolean; sameSite?: "Lax" | "Strict" }): string {
	const parts = [
		`${name}=${encodeURIComponent(value)}`,
		`Path=${options.path ?? "/"}`,
		`Max-Age=${options.maxAge}`,
		"HttpOnly",
		`SameSite=${options.sameSite ?? "Lax"}`,
	];
	if (options.secure) parts.push("Secure");
	return parts.join("; ");
}

function redirect(location: string, cookies: string[] = []): Response {
	const headers = new Headers({ location, "cache-control": "no-store" });
	for (const cookie of cookies) headers.append("set-cookie", cookie);
	return new Response(null, { status: 302, headers });
}

/** Only same-site paths are accepted as the post-login destination. */
export function safeNext(value: string | null | undefined): string {
	if (!value) return "/";
	if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\") || value.length > 512) return "/";
	return value;
}

function randomHex(bytes: number): string {
	const data = new Uint8Array(bytes);
	crypto.getRandomValues(data);
	return [...data].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function toBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(value: string): Uint8Array {
	const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
	const binary = atob(padded);
	const bytes = new Uint8Array(binary.length);
	for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
	return bytes;
}

async function signingKey(): Promise<CryptoKey> {
	const secret = `${softwareToken()}:vai-session-v1`;
	return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function signSession(user: SessionUser): Promise<string> {
	const payload: SessionPayload = { ...user, exp: Date.now() + SESSION_TTL_SECONDS * 1000 };
	const body = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
	const signature = await crypto.subtle.sign("HMAC", await signingKey(), new TextEncoder().encode(body));
	return `${body}.${toBase64Url(new Uint8Array(signature))}`;
}

async function verifySession(token: string): Promise<SessionPayload | null> {
	const dot = token.indexOf(".");
	if (dot <= 0) return null;
	const body = token.slice(0, dot);
	const signature = token.slice(dot + 1);
	try {
		const valid = await crypto.subtle.verify("HMAC", await signingKey(), fromBase64Url(signature), new TextEncoder().encode(body));
		if (!valid) return null;
		const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(body))) as SessionPayload;
		if (!payload || typeof payload.exp !== "number" || payload.exp <= Date.now()) return null;
		if (typeof payload.sub !== "string" || typeof payload.name !== "string") return null;
		return payload;
	} catch {
		return null;
	}
}

/** The signed-in user from the request cookie, or null. */
export async function readSession(request: Request): Promise<SessionUser | null> {
	const token = cookieValue(request, SESSION_COOKIE);
	if (!token) return null;
	const payload = await verifySession(token);
	if (!payload) return null;
	return { sub: payload.sub, name: payload.name, email: typeof payload.email === "string" ? payload.email : "" };
}

async function rengineJson(path: string, init?: RequestInit): Promise<{ success?: boolean; data?: Record<string, unknown>; message?: string } | null> {
	try {
		const response = await fetch(`${RENGINE_API}${path}`, {
			...init,
			headers: { accept: "application/json", "user-agent": USER_AGENT, ...(init?.headers ?? {}) },
			signal: AbortSignal.timeout(12_000),
		});
		if (!response.ok) return null;
		return (await response.json()) as { success?: boolean; data?: Record<string, unknown>; message?: string };
	} catch {
		return null;
	}
}

function postJson(path: string, body: unknown) {
	return rengineJson(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

/** GET /auth/login: start the REngine login flow. */
export async function handleLogin(request: Request): Promise<Response> {
	if (request.method !== "GET") return json(405, { error: "method_not_allowed" });
	const url = new URL(request.url);
	const secure = url.protocol === "https:";
	const token = softwareToken();
	if (!token) return redirect("/login?error=unavailable");
	const loginKeyResponse = await rengineJson(`/login-token?token=${encodeURIComponent(token)}`);
	const loginKey = loginKeyResponse?.success ? loginKeyResponse.data?.login_key : undefined;
	if (typeof loginKey !== "string" || loginKey === "") return redirect("/login?error=unavailable");

	const state = randomHex(16);
	const next = safeNext(url.searchParams.get("next"));
	const callback = `${url.origin}/auth/callback`;
	const authUrl = new URL(RENGINE_AUTH);
	authUrl.searchParams.set("port", callback);
	authUrl.searchParams.set("type", "loginkey");
	authUrl.searchParams.set("v", loginKey);
	authUrl.searchParams.set("state", state);
	authUrl.searchParams.set("env", "web");
	authUrl.searchParams.set("TE", "true");

	return redirect(authUrl.toString(), [
		cookieLine(STATE_COOKIE, state, { maxAge: FLOW_TTL_SECONDS, secure }),
		cookieLine(NEXT_COOKIE, next, { maxAge: FLOW_TTL_SECONDS, secure }),
	]);
}

function clearFlowCookies(secure: boolean): string[] {
	return [
		cookieLine(STATE_COOKIE, "", { maxAge: 0, secure }),
		cookieLine(NEXT_COOKIE, "", { maxAge: 0, secure }),
	];
}

/** GET /auth/callback: verify state, exchange the code, set the session cookie. */
export async function handleCallback(request: Request): Promise<Response> {
	if (request.method !== "GET") return json(405, { error: "method_not_allowed" });
	const url = new URL(request.url);
	const secure = url.protocol === "https:";
	const state = url.searchParams.get("state") ?? "";
	const expected = cookieValue(request, STATE_COOKIE) ?? "";
	if (state === "" || expected === "" || state !== expected) {
		return redirect("/login?error=state", clearFlowCookies(secure));
	}
	const type = url.searchParams.get("type") ?? "";
	const value = url.searchParams.get("v") ?? "";
	if (type === "error" || value === "") return redirect("/login?error=denied", clearFlowCookies(secure));

	let accessToken = "";
	if (type === "code") {
		const exchanged = await postJson("/exchange", { code: value });
		accessToken = typeof exchanged?.data?.token === "string" ? exchanged.data.token : "";
	} else if (type === "success") {
		// Direct-token fallback, in case the service answers without the code step.
		accessToken = value;
	}
	if (accessToken === "") return redirect("/login?error=exchange", clearFlowCookies(secure));

	const verified = await postJson("/verify-access-token", { token: accessToken });
	if (!verified?.success) return redirect("/login?error=invalid", clearFlowCookies(secure));

	const userResponse = await postJson("/get-user-by-token", { token: accessToken });
	const user = userResponse?.success ? userResponse.data : undefined;
	if (!user) return redirect("/login?error=user", clearFlowCookies(secure));

	const sub = String(user.uuid ?? user.id ?? "").trim();
	const email = typeof user.email === "string" ? user.email.trim() : "";
	const rawName = typeof user.username === "string" ? user.username.trim() : "";
	const name = rawName || email.split("@")[0] || "用户";
	if (sub === "" && email === "") return redirect("/login?error=user", clearFlowCookies(secure));

	const session = await signSession({ sub: sub || email, name, email });
	const next = safeNext(cookieValue(request, NEXT_COOKIE));
	return redirect(next, [
		cookieLine(SESSION_COOKIE, session, { maxAge: SESSION_TTL_SECONDS, secure }),
		...clearFlowCookies(secure),
	]);
}

/** GET /api/me: who is signed in. */
export async function handleMe(request: Request): Promise<Response> {
	if (request.method !== "GET") return json(405, { error: "method_not_allowed" });
	const user = await readSession(request);
	return json(200, { authenticated: Boolean(user), user }, { "cache-control": "no-store" });
}

/** POST /auth/logout: clear the session cookie. */
export async function handleLogout(request: Request): Promise<Response> {
	if (request.method !== "POST") return json(405, { error: "method_not_allowed" });
	if (requestSite(request) !== "same-origin") return json(403, { error: "forbidden" });
	const secure = new URL(request.url).protocol === "https:";
	return json(200, { ok: true }, { "set-cookie": cookieLine(SESSION_COOKIE, "", { maxAge: 0, secure }) });
}

/** Routes under /auth/* (tolerating a trailing slash added by the auth page). */
export async function handleAuth(request: Request, url: URL): Promise<Response> {
	const path = url.pathname.replace(/\/+$/, "") || "/";
	if (path === "/auth/login") return handleLogin(request);
	if (path === "/auth/callback") return handleCallback(request);
	if (path === "/auth/logout") return handleLogout(request);
	return json(404, { error: "not_found" });
}
