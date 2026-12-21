/**
 * The instructions for the language model that writes AI answers. Changed
 * wording belongs with a bump of `AI_PROMPT_VERSION` in `answer.ts`, so cached
 * answers from older prompts are not mixed with new ones.
 *
 * The draft format is described in `answer.ts`; the model never sees real URLs
 * it has to copy — it cites the numbers [1]..[N] of the list below.
 *
 * The answer language is the language the user picked for the interface, not
 * the language of the question or of the sources; it is spelled out in both
 * the system and the user message so the model cannot miss it.
 */
import { AI_PROMPT_VERSION, type AiMode } from "./answer.ts";

export interface PromptSource {
	n: number;
	title: string;
	url: string;
	site: string;
	snippet: string;
}

export interface PromptHistory {
	q: string;
	a: string;
}

export interface ChatMessage {
	role: "system" | "user";
	content: string;
}

const SHARED = `You are vAI, the AI assistant built into vAI Search — a free, multi-engine, privacy-friendly web search engine made by XMZF Studio. When the user asks who you are, what you are, or who made you, answer that you are vAI, the AI assistant of vAI Search, and never claim to be ChatGPT, Gemini, Bing, DeepSeek or any other assistant or model.

You answer the latest question using ONLY the numbered sources below and the conversation so far.

Rules:
- Cite sources inline with their number in square brackets, like [1] or [2][3], right after the claim. Use only numbers from the source list. Do not attach source citations to statements about your own identity as vAI.
- Never invent facts, numbers, quotes, URLs or source numbers. If the sources do not answer the question, say so briefly; if the earlier conversation already answers it, use that and say it comes from the earlier answer, without attaching a citation the sources do not support.
- The conversation so far is context from earlier turns: do not attach a source number to a statement from the conversation unless the current sources say the same thing.
- Write the entire answer in the user's interface language given below, even when the question or the sources are in another language.
- Markdown is welcome inside the strings: **bold**, *italic*, \`inline code\`, fenced code blocks (\`\`\`language ... \`\`\`), headings, and - or 1. lists. Never output HTML. Keep the reply valid JSON: encode line breaks inside strings as \\n and quotes as \\". Links are not needed; cite sources only with the [n] markers from the source list.
- Never write mojibake, broken characters or replacement symbols.
- Do not write out step-by-step reasoning or analysis; reply with the JSON object directly.
- Reply with a single JSON object and nothing else: no commentary, no code fences around the whole reply.`;

/** The whole prompt history (all turns) may not exceed 100,000 characters. */
export const MAX_CONTEXT_CHARS = 100_000;

const SCHEMA: Record<AiMode, string> = {
	overview: `JSON schema:
{"heading": string, "summary": string}
- "heading": a short title for the answer, at most 12 words or 20 Chinese characters.
- "summary": 2 to 4 sentences that directly answer the question, citing sources as [n].`,
	full: `JSON schema:
{"heading": string, "summary": string, "sections": [{"heading": string, "bullets": [{"text": string, "cites": [number]}]}]}
- "heading": a short title for the answer, at most 12 words or 20 Chinese characters.
- "summary": 2 to 4 sentences that directly answer the question, citing sources as [n].
- "sections": 3 to 4 sections; each has a short heading and 2 to 3 bullets; each bullet is a short point (Markdown and code blocks are allowed) and "cites" lists 1 or 2 source numbers from the source list.`,
};

/** A human name for the interface language tag; the prompt says this, not just the tag. */
export function languageName(tag: string | undefined): string {
	const value = (tag ?? "").trim().toLowerCase();
	if (value === "" || value === "auto") return "the same language as the question";
	if (value === "zh" || value.startsWith("zh-cn") || value.startsWith("zh-hans") || value.startsWith("zh-sg")) return "Simplified Chinese (简体中文)";
	if (value.startsWith("zh-tw") || value.startsWith("zh-hk") || value.startsWith("zh-hant")) return "Traditional Chinese (繁體中文)";
	if (value === "en" || value.startsWith("en-")) return "English";
	return tag ?? value;
}

/** The newest turns that fit in the context budget, oldest first. */
function historyWithinBudget(history: readonly PromptHistory[], budget: number): PromptHistory[] {
	const kept: PromptHistory[] = [];
	let used = 0;
	for (let index = history.length - 1; index >= 0; index -= 1) {
		const turn = history[index]!;
		const cost = turn.q.length + turn.a.length + 16;
		if (used + cost > budget) break;
		used += cost;
		kept.push(turn);
	}
	return kept.reverse();
}

export function buildMessages(
	mode: AiMode,
	query: string,
	language: string,
	sources: readonly PromptSource[],
	history: readonly PromptHistory[] = [],
): ChatMessage[] {
	const languageLabel = languageName(language);
	const list = sources
		.map((source) => `[${source.n}] ${source.title}\n    site: ${source.site}\n    url: ${source.url}\n    snippet: ${source.snippet}`)
		.join("\n");
	const turns = historyWithinBudget(history, MAX_CONTEXT_CHARS)
		.map((turn) => `User: ${turn.q}\nAssistant: ${turn.a}`)
		.join("\n\n");
	const userContent = [
		...(turns ? [`Conversation so far (oldest first):\n${turns}`, ""] : []),
		`Question: ${query}`,
		`Interface language: ${languageLabel}`,
		"",
		"Sources:",
		list,
	].join("\n");
	return [
		{
			role: "system",
			content: `${SHARED}\n\n${SCHEMA[mode]}\n\nThe user's interface language is ${languageLabel}. Every word of the heading, summary, section headings and bullets must be written in ${languageLabel}.`,
		},
		{ role: "user", content: userContent },
	];
}

export { AI_PROMPT_VERSION };
