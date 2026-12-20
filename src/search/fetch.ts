/** HTTP helpers shared by the engines: timeouts, polite headers, typed failures. */
import { engineError, type EngineError } from "./types.ts";

/** Sent to search engines that judge clients by browser fingerprints. */
export const BROWSER_UA =
	"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
/** Sent to open APIs, which ask for a contact address instead. */
export const APP_UA = "vAI-Search/1.0 (+https://s.xmzf.space/about)";

export interface FetchOptions {
	headers?: Record<string, string>;
	timeoutMs?: number;
	signal?: AbortSignal;
}

export interface FetchResult {
	status: number;
	text: string;
	headers: Headers;
}

/**
 * Fetches text with a deadline. Fails with an EngineError whose `reason` says
 * what kind of trouble it was, so callers never pass engine words to users.
 */
export async function fetchText(url: string, options: FetchOptions = {}): Promise<FetchResult> {
	const timeout = AbortSignal.timeout(options.timeoutMs ?? 8_000);
	const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
	let response: Response;
	try {
		response = await fetch(url, {
			headers: { "user-agent": APP_UA, accept: "text/html,application/json;q=0.9,*/*;q=0.8", ...options.headers },
			signal,
			redirect: "follow",
		});
	} catch (error) {
		if (options.signal?.aborted) throw error;
		if (timeout.aborted) throw engineError("timeout", `Request timed out: ${url}`);
		throw engineError("unavailable", `Network error for ${new URL(url).hostname}: ${error instanceof Error ? error.message : String(error)}`);
	}
	const text = await response.text();
	if (!response.ok) throw statusError(response.status, url);
	return { status: response.status, text, headers: response.headers };
}

export async function fetchJson<T>(url: string, options: FetchOptions = {}): Promise<T> {
	const result = await fetchText(url, { ...options, headers: { accept: "application/json", ...options.headers } });
	try {
		return JSON.parse(result.text) as T;
	} catch {
		throw engineError("invalid", `Response was not JSON from ${new URL(url).hostname}`);
	}
}

/** Turns an HTTP status into the failure category it usually means. */
export function statusError(status: number, url: string): EngineError {
	const host = new URL(url).hostname;
	if (status === 429) return engineError("blocked", `${host} is rate limiting requests (HTTP 429)`, status);
	if (status === 401 || status === 403) return engineError("blocked", `${host} refused the request (HTTP ${status})`, status);
	return engineError("unavailable", `${host} answered HTTP ${status}`, status);
}
