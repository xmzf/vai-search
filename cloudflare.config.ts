import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/worker.ts" with { type: "cf-worker" };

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
			// Workers AI: the decision-model judge (Clef, Cloudflare's open
			// decision models) runs through this binding. No API key needed; the
			// free plan's daily neuron allowance covers it.
			AI: bindings.ai({ dev: { remote: true } }),
			// The decision-model chain: clef (27B) is primary, clef-flash the
			// fast 9B fallback. clef trims queries better and picks more sources.
			JEV_PROVIDERS: bindings.text("clef,clef-flash"),
			// A whole number, unique in the account: Cloudflare rejects anything else.
			SEARCH_RATE_LIMIT: bindings.rateLimit({
				namespace: "2026122001",
				simple: { limit: 10, period: 60 },
			}),
			// Another System One provider (a hosted Jev model) can be added
			// alongside: uncomment and set its key in `.dev.vars`, then deploy.
			//   TYPESAFE_API_KEY: bindings.secret(),
			//   TYPESAFE_BASE_URL: bindings.text("https://…"),
			//   TYPESAFE_MODEL: bindings.text("jev-latest"),
		},
	},
});
