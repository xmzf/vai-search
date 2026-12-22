import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/worker.ts" with { type: "cf-worker" };

/** The config is evaluated by Node at build/dev time; no Node types are installed. */
declare const process: { env: Record<string, string | undefined> };

/**
 * vAI Search on Cloudflare Workers.
 *
 * This file is the single source of truth for the Worker: its name, triggers,
 * bindings and static assets. Deploy with the `cf` CLI (`cf deploy`).
 */
export default defineConfig({
	accountId: "ff64042bc85bd28e892445e98e9f4633",
	worker: {
		name: "vai-search",
		compatibilityDate: "2026-10-01",
		entrypoint,
		// Custom domain on the user's zone; Cloudflare creates the DNS record.
		domains: ["s.xmzf.space"],
		workersDev: false,
		// The Vite client build is served as static assets; unknown paths get the
		// app shell so /search works as a client-side route. The Worker reaches
		// the assets through the ASSETS binding below.
		assets: {
			notFoundHandling: "single-page-application",
			// Public pages need Worker-generated metadata; /api/*, /auth/* and
			// /healthz must reach the Worker too (everything else is served as a
			// static asset or the SPA shell).
			runWorkerFirst: ["/", "/about", "/about/", "/api/*", "/auth/*", "/healthz"],
		},
		// Workers' log retains what the code prints, but neither the queries in
		// request URLs nor one invocation per request: searches stay private.
		observability: {
			enabled: true,
			logs: { enabled: true, invocationLogs: false },
			redactQueryString: true,
		},
		env: {
			ASSETS: bindings.assets(),
			// SearXNG on the VPS, reached through the Cloudflare Tunnel.
			SEARXNG_URL: bindings.text("https://s-api.xmzf.space"),
			SEARXNG_KEY: bindings.secret(),
			// 热土引擎 unified identity (software token for "vAI_Search"); set in
			// .dev.vars / GitHub Actions secrets, never committed.
			RENGINE_TOKEN: bindings.secret(),
			// Workers AI: the decision-model judge (Clef, Cloudflare's open
			// decision models) runs through this binding. No API key needed; the
			// free plan's daily neuron allowance covers it.
			AI: bindings.ai({ dev: { remote: true } }),
			// The decision-model chain: clef (27B) is primary, clef-flash the
			// fast 9B fallback. clef trims queries better and picks more sources.
			// The environment variables are local-development overrides only;
			// deployed values remain the defaults here.
			JEV_PROVIDERS: bindings.text(process.env.JEV_PROVIDERS ?? "clef,clef-flash"),
			// The separate language model for AI answers: an OpenAI-compatible
			// endpoint (Lunora; deepseek-v4.1-flash). The key is a secret in
			// .dev.vars; the environment variables let local development point at a
			// stand-in without touching the deployed defaults.
			SUMMARY_API_KEY: bindings.secret(),
			SUMMARY_BASE_URL: bindings.text(process.env.SUMMARY_BASE_URL ?? "https://api.uselunora.com/v1"),
			SUMMARY_MODEL: bindings.text(process.env.SUMMARY_MODEL ?? "deepseek-v4.1-flash"),
			TYPESAFE_API_KEY: bindings.secret(),
			TYPESAFE_BASE_URL: bindings.text(process.env.TYPESAFE_BASE_URL ?? ""),
			TYPESAFE_MODEL: bindings.text(process.env.TYPESAFE_MODEL ?? ""),
			// KV holds AI answers so the same question is written once and then
			// served to everyone, from every colo.
			AI_CACHE: bindings.kv({ id: "045a6ad1a70a4b68a7e631cb2260af4d" }),
			// D1 holds atomic daily AI counters (10 conversations per IP per day,
			// per-minute burst guard, global daily generation cap).
			AI_LIMITS: bindings.d1({ id: "eae8a597-f807-4927-8c20-0e561632363c" }),
			// A whole number, unique in the account: Cloudflare rejects anything else.
			SEARCH_RATE_LIMIT: bindings.rateLimit({
				namespace: "2026122001",
				simple: { limit: 10, period: 60 },
			}),
			// AI-tab searches are stricter: each one may reach the language model.
			AI_RATE_LIMIT: bindings.rateLimit({
				namespace: "2026122101",
				simple: { limit: 8, period: 60 },
			}),
			// Turnstile loads only when a search exceeds the separate burst threshold.
			TURNSTILE_SITE_KEY: bindings.secret(),
			TURNSTILE_SECRET_KEY: bindings.secret(),
			SEARCH_VERIFICATION_SECRET: bindings.secret(),
			SEARCH_BURST_LIMIT: bindings.rateLimit({
				namespace: "2026122102",
				simple: { limit: 8, period: 10 },
			}),
			VERIFY_RATE_LIMIT: bindings.rateLimit({
				namespace: "2026122103",
				simple: { limit: 12, period: 60 },
			}),
			AUX_RATE_LIMIT: bindings.rateLimit({
				namespace: "2026122104",
				simple: { limit: 120, period: 60 },
			}),
		},
	},
});
