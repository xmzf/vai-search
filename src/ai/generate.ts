/**
 * The language model behind AI answers, kept behind a small boundary so the
 * provider can be swapped without touching the pipeline.
 *
 * The operator supplies an OpenAI-compatible chat completions endpoint
 * (`SUMMARY_API_KEY`, `SUMMARY_BASE_URL`, `SUMMARY_MODEL`). Until those are
 * set the AI features stay off: the decision model (Clef) only makes decisions,
 * it never writes answer prose.
 */
import type { AiMode } from "./answer.ts";
import { buildMessages, type ChatMessage, type PromptSource } from "./prompt.ts";

export interface SummaryConfig {
	provider: "openai";
	model: string;
	apiKey: string;
	baseUrl: string;
}

function fields(env: unknown): Record<string, unknown> {
	return typeof env === "object" && env !== null ? (env as Record<string, unknown>) : {};
}

function text(env: Record<string, unknown>, name: string): string | undefined {
	const value = env[name];
	return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/** Reads the configured language model; undefined when the operator has not supplied one. */
export function summaryConfig(env: unknown): SummaryConfig | undefined {
	const values = fields(env);
	const apiKey = text(values, "SUMMARY_API_KEY");
	const baseUrl = text(values, "SUMMARY_BASE_URL");
	const model = text(values, "SUMMARY_MODEL");
	if (apiKey && apiKey !== "unset" && baseUrl && model) {
		return { provider: "openai", apiKey, baseUrl: baseUrl.replace(/\/+$/, ""), model };
	}
	return undefined;
}

/** Pulls the assistant's text out of either provider's response shape. */
export function textOf(body: unknown): string {
	if (!body || typeof body !== "object") return "";
	const record = body as {
		choices?: { message?: { content?: unknown }; text?: unknown }[];
		response?: unknown;
		result?: { response?: unknown };
	};
	const candidates = [record.choices?.[0]?.message?.content, record.choices?.[0]?.text, record.response, record.result?.response];
	for (const value of candidates) {
		if (typeof value === "string" && value.trim() !== "") return value;
		if (Array.isArray(value)) {
			const joined = value
				.map((part) => (typeof part === "string" ? part : typeof (part as { text?: unknown })?.text === "string" ? (part as { text: string }).text : ""))
				.join("");
			if (joined.trim() !== "") return joined;
		}
	}
	return "";
}

export interface SummaryPrompt {
	query: string;
	language: string;
	sources: readonly PromptSource[];
}

export interface GeneratedSummary {
	text: string;
	model: string;
}

/** Asks the configured model for one JSON draft. */
export async function generateSummary(config: SummaryConfig, mode: AiMode, prompt: SummaryPrompt, signal?: AbortSignal): Promise<GeneratedSummary> {
	const messages = buildMessages(mode, prompt.query, prompt.language, prompt.sources);
	const maxTokens = mode === "full" ? 1200 : 500;

	const response = await fetch(`${config.baseUrl}/chat/completions`, {
		method: "POST",
		headers: { "content-type": "application/json", authorization: `Bearer ${config.apiKey}` },
		body: JSON.stringify({ model: config.model, messages, temperature: 0.2, max_tokens: maxTokens }),
		signal,
	});
	if (!response.ok) {
		await response.body?.cancel().catch(() => undefined);
		throw new Error(`summary provider HTTP ${response.status}`);
	}
	const text = textOf(await response.json());
	if (text.trim() === "") throw new Error("summary provider returned an empty reply");
	return { text, model: config.model };
}

export type { ChatMessage };
