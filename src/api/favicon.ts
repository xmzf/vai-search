/**
 * GET /api/favicon?host=…: a site's icon, so the results page makes one
 * request to us instead of one to every site it lists.
 *
 * Only two fixed icon services are ever contacted, with the host as a query
 * parameter, so this is not a proxy to arbitrary addresses. Both answer 404
 * for a site they do not know, which the page turns into a letter avatar.
 */
import { env } from "cloudflare:workers";
import { APP_UA } from "../search/fetch.ts";
import { limitAuxiliary, requestSite } from "./http.ts";

/** A DNS name: letters, digits, hyphens and underscores in labels, an alphabetic top level. */
const HOST_PATTERN = /^(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z]{2,63}$/i;
const TTL_SECONDS = 7 * 24 * 3600;
const MISSING_TTL_MS = 6 * 3600 * 1000;
const FETCH_TIMEOUT_MS = 4_000;

const SERVICES = [
	(host: string) => `https://icons.duckduckgo.com/ip3/${host}.ico`,
	(host: string) => `https://www.google.com/s2/favicons?domain=${host}&sz=64`,
];

/** Hosts without an icon, with when to ask again; spares the services repeated misses. */
const missing = new Map<string, number>();

function notFound(): Response {
	return new Response(null, { status: 404, headers: { "cache-control": "private, max-age=3600" } });
}

export async function handleFavicon(request: Request, url: URL): Promise<Response> {
	if (request.method !== "GET" && request.method !== "HEAD") {
		return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
	}
	if (requestSite(request) === "cross-site") return new Response(null, { status: 403 });

	const host = (url.searchParams.get("host") ?? "").trim().toLowerCase();
	if (!HOST_PATTERN.test(host)) return notFound();

	const edge = caches.default;
	const key = new Request(`https://favicon.vai.search/${host}`);
	const cached = await edge.match(key);
	if (cached) return cached;

	const missedAt = missing.get(host);
	if (missedAt !== undefined && missedAt > Date.now()) return notFound();

	const limited = await limitAuxiliary(request, env.AUX_RATE_LIMIT, "favicon");
	if (limited) return limited;

	const headers = { "user-agent": APP_UA, accept: "image/*" };
	for (const service of SERVICES) {
		try {
			const response = await fetch(service(host), { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
			const type = response.headers.get("content-type") ?? "";
			if (!response.ok || !type.startsWith("image/") || !response.body) continue;
			const icon = new Response(response.body, {
				headers: {
					"content-type": type,
					"cache-control": `public, max-age=${TTL_SECONDS}`,
					"content-security-policy": "default-src 'none'; sandbox",
					"x-content-type-options": "nosniff",
				},
			});
			await edge.put(key, icon.clone());
			return icon;
		} catch {
			// The next service gets its chance.
		}
	}
	missing.set(host, Date.now() + MISSING_TTL_MS);
	return notFound();
}
