/**
 * Brave Search no longer puts real addresses in its results: each link is a
 * cloaked token that Brave's own site turns into the address at click time.
 * The token is resolved the same way here, with one lightweight request per
 * result straight from the Worker. (Brave answers this endpoint on Cloudflare's
 * network, where it does not answer a search.)
 */
import { BROWSER_UA } from "./fetch.ts";
import { decodeEntities } from "./text.ts";
import { engineError, type RawResult } from "./types.ts";

const TOKEN = /\/go\/v1\/([A-Za-z0-9_-]{20,})/;
/** Results whose links are resolved; the rest of a lane is dropped rather than shown as cloaked links. */
const MAX_RESOLVED = 10;
// Attribute order in a tag is not fixed, so the pattern asserts every attribute it needs.
const DESTINATION = /<a\s(?=[^>]*\bhref="([^"]+)")(?=[^>]*class="[^"]*\bdestination\b)[^>]*>/;

/** The cloaked-link token in a Brave result URL, or null when the URL is a real address. */
export function braveToken(url: string): string | null {
	return TOKEN.exec(url)?.[1] ?? null;
}

async function targetOf(token: string, signal?: AbortSignal): Promise<string> {
	const timeout = AbortSignal.timeout(5_000);
	const response = await fetch(`https://search.brave.com/go/v1/${token}`, {
		headers: { "user-agent": BROWSER_UA, accept: "text/html,*/*;q=0.8" },
		redirect: "manual",
		signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
	});
	// A client Brave trusts is redirected; any other gets a page naming the address.
	const location = response.headers.get("location");
	if (location && /^https?:\/\//i.test(location)) {
		void response.body?.cancel();
		return location;
	}
	const html = await response.text();
	const destination = DESTINATION.exec(html)?.[1];
	if (destination && /^https?:\/\//i.test(destination)) return decodeEntities(destination);
	throw engineError("blocked", "Brave did not reveal the link target");
}

/** Replaces cloaked links with real addresses. A result whose link stays cloaked is dropped: it cannot be shown. */
export async function revealBraveLinks(items: RawResult[], signal?: AbortSignal): Promise<RawResult[]> {
	const cloaked = items.filter((item) => item.engine === "brave" && braveToken(item.url));
	if (cloaked.length === 0) return items;
	await Promise.all(
		cloaked.slice(0, MAX_RESOLVED).map(async (item) => {
			const token = braveToken(item.url);
			if (!token) return;
			try {
				item.url = await targetOf(token, signal);
			} catch (error) {
				if (signal?.aborted) throw error;
			}
		}),
	);
	return items.filter((item) => item.engine !== "brave" || !braveToken(item.url));
}
