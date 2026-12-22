/** POST /api/search: newline-delimited JSON, one SearchEvent per line. */
import { env } from "cloudflare:workers";
import { summaryConfig } from "../ai/generate.ts";
import { createLimitStore, takeConversationTurn } from "../ai/limits.ts";
import { createAiService } from "../ai/service.ts";
import { configuredModels, guarded, selectModel } from "../judge/judge.ts";
import { judgeConfig } from "../judge/config.ts";
import { askStream, type SearchEvent, type SearchInput } from "../pipeline.ts";
import { kvLaneCache, laneCache, hashKey } from "../search/cache.ts";
import { SOURCES, sourceAvailable } from "../search/sources.ts";
import { queryLanguage } from "../search/language.ts";
import { clientIp, json, languageTag, requestSite, searxngConfig } from "./http.ts";
import { ValidationError, validateSearchRequest } from "./validate.ts";
import { searchVerification } from "./verification.ts";

/** Overall deadline; engines and the streamed answer model share it. */
const REQUEST_TIMEOUT_MS = 60_000;
const RETRY_AFTER_SECONDS = 30;

export async function handleSearch(request: Request): Promise<Response> {
	if (request.method !== "POST") return json(405, { error: "method_not_allowed" });
	if (requestSite(request) !== "same-origin") {
		return json(403, { error: "forbidden", message: "Searches must start from this site's own pages." });
	}

	let body;
	try {
		body = validateSearchRequest(await request.json());
	} catch (error) {
		const message = error instanceof ValidationError ? error.message : "Invalid JSON body";
		return json(400, { error: "bad_request", message });
	}

	const challenge = await searchVerification(request, env);
	if (challenge) return challenge;

	const aiMode = body.vertical === "ai";
	const address = clientIp(request);
	const { success } = await env.SEARCH_RATE_LIMIT.limit({ key: address });
	if (!success) {
		return json(
			429,
			{ error: "rate_limited", message: "Too many searches from this address. Try again in a minute." },
			{ "retry-after": String(RETRY_AFTER_SECONDS) },
		);
	}
	// The AI tab is stricter: every turn counts against the per-minute burst
	// guard and the daily 10 conversations per IP (atomic in D1).
	const cache = laneCache(caches.default);
	const aiCache = env.AI_CACHE ? kvLaneCache(env.AI_CACHE) : cache;
	const limits = createLimitStore(env, aiCache);
	const clientId = hashKey(address);
	if (aiMode) {
		const { success: aiAllowed } = await env.AI_RATE_LIMIT.limit({ key: address });
		if (!aiAllowed) {
			return json(
				429,
				{ error: "rate_limited", message: "Too many AI requests from this address. Try again in a minute." },
				{ "retry-after": String(RETRY_AFTER_SECONDS) },
			);
		}
		if (!(await takeConversationTurn(limits, clientId))) {
			const body = `${JSON.stringify({ type: "ai", mode: "full", reason: "limited" })}\n${JSON.stringify({ type: "done", totalMs: 0 })}\n`;
			return new Response(body, {
				status: 200,
				headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" },
			});
		}
	}

	const searchLanguage = queryLanguage(body.q).tag;
	const input: SearchInput = {
		request: body.q,
		// The AI tab searches the open web through the judge, then answers from the hits.
		vertical: aiMode ? "all" : body.vertical,
		// `any` in the URL means "let the judge decide", not "force any time".
		window: body.w && body.w !== "any" ? body.w : undefined,
		sources: body.s,
		language: searchLanguage,
		// The interface language the user picked decides the answer language.
		replyLanguage: languageTag(body.lang) ?? searchLanguage,
		...(body.history && body.history.length > 0 ? { history: body.history } : {}),
		// A stable, non-reversible client tag for the AI daily generation limit.
		clientId,
		page: body.page,
		safeSearch: body.safe,
		from: body.from,
		to: body.to,
		...(aiMode ? { ai: true } : {}),
	};
	const ai = createAiService(env, aiCache, limits);
	const chain = selectModel(judgeConfig(env), body.m);
	const judge = guarded(
		chain,
		undefined,
		cache,
		configuredModels(chain)
			.map((option) => option.id)
			.join(","),
	);
	const deps = { judge, searxng: searxngConfig(env), cache, ...(ai ? { ai } : {}) };

	const signal = AbortSignal.any([request.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]);
	const encoder = new TextEncoder();
	const stream = new ReadableStream<Uint8Array>({
		async start(controller) {
			const send = (event: SearchEvent | { type: "error"; message: string }) =>
				controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
			try {
				for await (const event of askStream(deps, input, signal)) send(event);
			} catch (error) {
				const message = error instanceof Error ? error.message : "Search failed";
				console.error("[search] failed", message);
				if (!signal.aborted) send({ type: "error", message });
			} finally {
				try {
					controller.close();
				} catch {
					// The client may have gone away; nothing left to close.
				}
			}
		},
	});
	return new Response(stream, {
		headers: {
			"content-type": "application/x-ndjson; charset=utf-8",
			"cache-control": "no-store",
			"x-accel-buffering": "no",
		},
	});
}

/** GET /api/config: what this deployment can do, without any credentials. */
export async function handleConfig(): Promise<Response> {
	const searxng = searxngConfig(env);
	const config = judgeConfig(env);
	return json(
		200,
		{
			ok: true,
			judge: config ? "model" : "heuristic",
			models: configuredModels(config).map((model) => ({ id: model.id, label: model.label })),
			ai: Boolean(summaryConfig(env)),
			searxng: Boolean(searxng),
			sources: SOURCES.map((source) => ({ id: source.id, available: sourceAvailable(source, Boolean(searxng)) })),
		},
		{ "cache-control": "public, max-age=60" },
	);
}
