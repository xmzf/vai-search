import { env } from "cloudflare:workers";
import { handleAuth, handleMe } from "./api/auth.ts";
import { handleFavicon } from "./api/favicon.ts";
import { handleImage } from "./api/image.ts";
import { json } from "./api/http.ts";
import { handleConfig, handleSearch } from "./api/search.ts";
import { handleSuggest } from "./api/suggest.ts";
import { handleVerification } from "./api/verification.ts";
import { laneCache } from "./search/cache.ts";
import { addPublicPageSeo } from "./seo.ts";

/**
 * vAI Search on Cloudflare Workers.
 *
 * `/api/*` is this Worker; everything else is the static app, whose unknown
 * paths fall back to the app shell.
 */

const SECURITY_HEADERS: Record<string, string> = {
	"referrer-policy": "strict-origin-when-cross-origin",
	"x-content-type-options": "nosniff",
	"x-frame-options": "DENY",
	"permissions-policy": "camera=(), microphone=(), geolocation=()",
	"cross-origin-opener-policy": "same-origin",
};

/** The same response with the security headers added. */
function secure(response: Response): Response {
	const headers = new Headers(response.headers);
	for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
	return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function health(request: Request): Response {
	return json(200, { ok: true, colo: request.cf?.colo ?? null });
}

async function api(request: Request, url: URL): Promise<Response> {
	const path = url.pathname;
	if (path === "/healthz") return health(request);
	if (path === "/api/search") return handleSearch(request);
	if (path === "/api/verify") return handleVerification(request, env);
	if (path === "/api/suggest") return handleSuggest(request, url, laneCache(caches.default));
	if (path === "/api/favicon") return handleFavicon(request, url);
	if (path === "/api/image") return handleImage(request, url);
	if (path === "/api/me") return handleMe(request);
	if (path === "/api/config") return request.method === "GET" ? handleConfig() : json(405, { error: "method_not_allowed" });

	return json(404, { error: "not_found" });
}

export default {
	async fetch(request): Promise<Response> {
		const url = new URL(request.url);
		if (url.pathname.startsWith("/auth/")) return secure(await handleAuth(request, url));
		if (url.pathname.startsWith("/api/") || url.pathname === "/healthz") return secure(await api(request, url));
		return secure(addPublicPageSeo(await env.ASSETS.fetch(request), url.pathname));
	},
} satisfies ExportedHandler;
