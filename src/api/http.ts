/** Shared plumbing for the API routes. */
export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
	});
}

export type Site = "same-origin" | "cross-site" | "unknown";

/**
 * Where a browser request came from, as the browser itself reports it. This is
 * a boundary against other sites driving the API through a visitor's browser,
 * not authentication.
 */
export function requestSite(request: Request): Site {
	const origin = request.headers.get("origin");
	// Browsers send Origin on every POST, so a different value is conclusive.
	if (origin) return origin === new URL(request.url).origin ? "same-origin" : "cross-site";
	const site = request.headers.get("sec-fetch-site");
	if (site === "same-origin" || site === "none") return "same-origin";
	// `same-site` covers a sibling subdomain: a different site for this purpose.
	if (site) return "cross-site";
	return "unknown";
}

export function clientIp(request: Request): string {
	return request.headers.get("cf-connecting-ip") ?? "anonymous";
}

/** The VPS backend, when this deployment has both its address and its key. */
export function searxngConfig(env: { SEARXNG_URL?: string; SEARXNG_KEY?: string }): { url: string; key: string } | undefined {
	return env.SEARXNG_URL && env.SEARXNG_KEY ? { url: env.SEARXNG_URL, key: env.SEARXNG_KEY } : undefined;
}

export interface RateLimit {
	limit(options: { key: string }): Promise<{ success: boolean }>;
}

/** An auxiliary cache miss can degrade gracefully if the edge limiter is unavailable. */
export async function limitAuxiliary(request: Request, limiter: RateLimit, endpoint: string): Promise<Response | undefined> {
	const result = await limiter.limit({ key: `${endpoint}:${clientIp(request)}` }).catch(() => undefined);
	if (result?.success === false) return json(429, { error: "rate_limited" }, { "retry-after": "60" });
}

/** Language tag from the client, or undefined when it is not shaped like one. */
export function languageTag(value: string | null | undefined): string | undefined {
	return value && /^[a-zA-Z]{2,3}(-[a-zA-Z]{2,4})?$/.test(value) ? value : undefined;
}
