/**
 * Builds the decision-model chain from the Worker environment. No provider
 * configured is a valid state: the built-in heuristic judge answers then.
 *
 * `JEV_PROVIDERS` is the switch: only listed providers are used, in the order
 * given. The first listed provider with credentials is primary and the others
 * are fallbacks for credit, rate-limit and server failures.
 *
 * Adapted from Jev Search (https://github.com/superagents-lab/jev-search),
 * MIT License, Copyright (c) 2026 Search1API.
 */
import type { JudgeConfig, ProviderConfig, ProviderId } from "./systemone.ts";

/** The names this module reads; every one is optional. */
export interface JudgeEnv {
	/** Comma-separated providers in order of preference, e.g. `typesafe,cloudflare`. */
	JEV_PROVIDERS?: string;
	TYPESAFE_API_KEY?: string;
	/** A Jev-compatible endpoint; lets a self-hosted model serve the same protocol. */
	TYPESAFE_BASE_URL?: string;
	TYPESAFE_MODEL?: string;
	AI_GATEWAY_API_KEY?: string;
	AI_GATEWAY_MODEL?: string;
	AI?: unknown;
	CLOUDFLARE_AI_MODEL?: string;
	OPENAI_API_KEY?: string;
	OPENAI_DECISIONS_MODEL?: string;
}

export const DEFAULT_PROVIDER_ORDER: readonly ProviderId[] = ["typesafe"];

const ALIASES: Record<string, ProviderId> = {
	typesafe: "typesafe",
	vercel: "vercel",
	"vercel-ai-gateway": "vercel",
	cloudflare: "cloudflare",
	"cloudflare-workers-ai": "cloudflare",
	clef: "clef",
	"clef-flash": "clef-flash",
	"cloudflare-clef": "clef",
	"cloudflare-clef-flash": "clef-flash",
	openai: "openai",
	"openai-decisions": "openai",
};

const CREDENTIAL: Record<ProviderId, string> = {
	typesafe: "TYPESAFE_API_KEY",
	vercel: "AI_GATEWAY_API_KEY",
	cloudflare: "the AI binding in cloudflare.config.ts",
	clef: "the AI binding in cloudflare.config.ts",
	"clef-flash": "the AI binding in cloudflare.config.ts",
	openai: "OPENAI_API_KEY",
};

type Fields = Record<string, unknown>;

/**
 * The environment is whatever the platform hands over, so it is read by name
 * instead of trusted to match `JudgeEnv`.
 */
function fields(env: unknown): Fields {
	return typeof env === "object" && env !== null ? (env as Fields) : {};
}

function text(env: Fields, name: string): string | undefined {
	const raw = env[name];
	const value = typeof raw === "string" ? raw.trim() : "";
	return value !== "" ? value : undefined;
}

function parseOrder(value: string | undefined): ProviderId[] {
	const names = (value ?? "")
		.split(",")
		.map((name) => name.trim().toLowerCase())
		.filter((name) => name !== "");
	if (names.length === 0) return [...DEFAULT_PROVIDER_ORDER];
	const order: ProviderId[] = [];
	for (const name of names) {
		const id = ALIASES[name];
		if (!id) {
			throw new Error(`JEV_PROVIDERS lists unknown provider "${name}"; use ${Object.keys(ALIASES).join(", ")}`);
		}
		if (!order.includes(id)) order.push(id);
	}
	return order;
}

function isBinding(value: unknown): value is { run(model: string, inputs: unknown, options?: { signal?: AbortSignal }): Promise<unknown> } {
	return typeof value === "object" && value !== null && typeof (value as { run?: unknown }).run === "function";
}

function configured(env: Fields, id: ProviderId): ProviderConfig | undefined {
	switch (id) {
		case "typesafe": {
			const apiKey = text(env, "TYPESAFE_API_KEY");
			return apiKey && apiKey !== "unset"
				? { provider: "typesafe", apiKey, baseUrl: text(env, "TYPESAFE_BASE_URL"), model: text(env, "TYPESAFE_MODEL") }
				: undefined;
		}
		case "vercel": {
			const apiKey = text(env, "AI_GATEWAY_API_KEY");
			return apiKey ? { provider: "vercel", apiKey, model: text(env, "AI_GATEWAY_MODEL") } : undefined;
		}
		case "cloudflare": {
			const ai = env.AI;
			return isBinding(ai) ? { provider: "cloudflare", ai, model: text(env, "CLOUDFLARE_AI_MODEL") } : undefined;
		}
		case "clef":
		case "clef-flash": {
			const ai = env.AI;
			return isBinding(ai) ? { provider: id, ai } : undefined;
		}
		case "openai": {
			const apiKey = text(env, "OPENAI_API_KEY");
			return apiKey ? { provider: "openai", apiKey, model: text(env, "OPENAI_DECISIONS_MODEL") } : undefined;
		}
	}
}

/** The provider chain, or undefined when no listed provider has credentials. */
export function judgeConfig(env: unknown): JudgeConfig | undefined {
	const fieldsOfEnv = fields(env);
	const providers = parseOrder(text(fieldsOfEnv, "JEV_PROVIDERS"))
		.map((id) => configured(fieldsOfEnv, id))
		.filter((provider): provider is ProviderConfig => provider !== undefined);
	return providers.length > 0 ? { providers } : undefined;
}

/** True when a provider is listed but lacks what it needs, so the operator can be told. */
export function missingCredentials(env: unknown): string[] {
	const order = parseOrder(text(fields(env), "JEV_PROVIDERS"));
	return order.filter((id) => configured(fields(env), id) === undefined).map((id) => CREDENTIAL[id]);
}
