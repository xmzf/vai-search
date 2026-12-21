/**
 * The language model behind AI answers, kept behind a small boundary so the
 * provider can be swapped without touching the pipeline.
 *
 * The operator supplies an OpenAI-compatible chat completions endpoint
 * (`SUMMARY_API_KEY`, `SUMMARY_BASE_URL`, `SUMMARY_MODEL`). Until those are
 * set the AI features stay off: the decision model (Clef) only makes decisions,
 * it never writes answer prose.
 *
 * Generation is always streamed (`stream: true`, SSE). Reasoning deltas some
 * models emit (`reasoning_content`) are ignored; only answer text is yielded.
 */
import type { AiMode } from "./answer.ts";
import { buildMessages, type ChatMessage, type PromptHistory, type PromptSource } from "./prompt.ts";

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
	history?: readonly PromptHistory[];
}

function deltaText(value: unknown): string {
	if (typeof value === "string") return value;
	if (Array.isArray(value)) {
		return value
			.map((part) => (typeof part === "string" ? part : typeof (part as { text?: unknown })?.text === "string" ? (part as { text: string }).text : ""))
			.join("");
	}
	return "";
}

/** Streams the JSON draft from the configured model, one text delta at a time. */
export async function* streamSummary(
	config: SummaryConfig,
	mode: AiMode,
	prompt: SummaryPrompt,
	signal?: AbortSignal,
): AsyncGenerator<string> {
	const messages = buildMessages(mode, prompt.query, prompt.language, prompt.sources, prompt.history ?? []);
	const maxTokens = mode === "full" ? 1200 : 500;

	const response = await fetch(`${config.baseUrl}/chat/completions`, {
		method: "POST",
		headers: { "content-type": "application/json", authorization: `Bearer ${config.apiKey}` },
		body: JSON.stringify({
			model: config.model,
			messages,
			temperature: 0.2,
			max_tokens: maxTokens,
			stream: true,
			// DeepSeek v4.1 flash decides how much to think unless told; answers here are short JSON, so switch it off.
			...(config.model.startsWith("deepseek-v4.1-flash") ? { thinking: { type: "disabled" } } : {}),
		}),
		signal,
	});
	if (!response.ok || !response.body) {
		await response.body?.cancel().catch(() => undefined);
		throw new Error(`summary provider HTTP ${response.status}`);
	}

	const contentType = response.headers.get("content-type") ?? "";
	if (!contentType.includes("text/event-stream")) {
		// Some gateways ignore `stream` and answer with one JSON object.
		const whole = textOf(await response.json());
		if (whole.trim() === "") throw new Error("summary provider returned an empty reply");
		yield whole;
		return;
	}

	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let buffer = "";
	let yielded = false;

	const parseLine = (line: string): string => {
		const trimmed = line.trim();
		if (trimmed === "" || trimmed.startsWith(":") || !trimmed.startsWith("data:")) return "";
		const payload = trimmed.slice(5).trim();
		if (payload === "" || payload === "[DONE]") return "";
		try {
			const json = JSON.parse(payload) as {
				choices?: { delta?: { content?: unknown }; message?: { content?: unknown } }[];
			};
			const choice = json.choices?.[0];
			return deltaText(choice?.delta?.content ?? choice?.message?.content);
		} catch {
			// A partial or non-JSON keep-alive line is skipped.
			return "";
		}
	};

	try {
		for (;;) {
			const { value, done } = await reader.read();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			let newline = buffer.indexOf("\n");
			while (newline !== -1) {
				const line = buffer.slice(0, newline).replace(/\r$/, "");
				buffer = buffer.slice(newline + 1);
				newline = buffer.indexOf("\n");
				const piece = parseLine(line);
				if (piece !== "") {
					yielded = true;
					yield piece;
				}
			}
		}
		buffer += decoder.decode();
		if (buffer.trim() !== "") {
			const piece = parseLine(buffer);
			if (piece !== "") {
				yielded = true;
				yield piece;
			}
		}
	} finally {
		await reader.cancel().catch(() => undefined);
	}

	if (!yielded) throw new Error("summary provider returned an empty reply");
}

export type { ChatMessage };
