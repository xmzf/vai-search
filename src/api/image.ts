/**
 * GET /api/image?url=…: a picture from one of the few hosts mainland China
 * cannot reach directly (Wikipedia's and YouTube's image servers), fetched by
 * the Worker on the viewer's behalf. The allow-list is the whole of the
 * security here: nothing outside it is ever requested, so this is not a proxy.
 */
import { env } from "cloudflare:workers";
import { APP_UA } from "../search/fetch.ts";
import { limitAuxiliary, requestSite } from "./http.ts";

const HOSTS = new Set(["upload.wikimedia.org", "thumb.wikimedia.org", "i.ytimg.com", "img.youtube.com"]);
const TTL_SECONDS = 7 * 24 * 3600;
const FETCH_TIMEOUT_MS = 6_000;

function notFound(): Response {
	return new Response(null, { status: 404, headers: { "cache-control": "public, max-age=300" } });
}

export async function handleImage(request: Request, url: URL): Promise<Response> {
	if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
	if (requestSite(request) === "cross-site") return new Response(null, { status: 403 });

	let target: URL;
	try {
		target = new URL(url.searchParams.get("url") ?? "");
	} catch {
		return notFound();
	}
	if (target.protocol !== "https:" || !HOSTS.has(target.hostname)) return notFound();

	const edge = caches.default;
	const key = new Request(`https://image.vai.search/${encodeURIComponent(target.href)}`);
	const cached = await edge.match(key);
	if (cached) return cached;

	const limited = await limitAuxiliary(request, env.AUX_RATE_LIMIT, "image");
	if (limited) return limited;

	// A host that fails, throttles or answers with something that is not a picture is a miss.
	const upstream = await fetch(target, {
		headers: { "user-agent": APP_UA, accept: "image/avif,image/webp,image/*;q=0.8,*/*;q=0.5" },
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
	}).catch(() => null);
	const type = upstream?.headers.get("content-type") ?? "";
	if (!upstream || !upstream.ok || !type.startsWith("image/") || !upstream.body) return notFound();

	const image = new Response(upstream.body, {
		headers: {
			"content-type": type,
			"cache-control": `public, max-age=${TTL_SECONDS}`,
			"content-security-policy": "default-src 'none'; sandbox",
			"x-content-type-options": "nosniff",
		},
	});
	await edge.put(key, image.clone());
	return image;
}
