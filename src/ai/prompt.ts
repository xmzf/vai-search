/**
 * The instructions for the language model that writes AI answers. Changed
 * wording belongs with a bump of `AI_PROMPT_VERSION` in `answer.ts`, so cached
 * answers from older prompts are not mixed with new ones.
 *
 * The draft format is described in `answer.ts`; the model never sees real URLs
 * it has to copy — it cites the numbers [1]..[N] of the list below.
 */
import { AI_PROMPT_VERSION, type AiMode } from "./answer.ts";

export interface PromptSource {
	n: number;
	title: string;
	url: string;
	site: string;
	snippet: string;
}

export interface ChatMessage {
	role: "system" | "user";
	content: string;
}

const SHARED = `You are the answer engine behind vAI Search. Answer the user's question using ONLY the numbered sources below.

Rules:
- Cite sources inline with their number in square brackets, like [1] or [2][3], right after the claim. Use only numbers from the source list.
- Never invent facts, numbers, quotes, URLs or source numbers. If the sources do not answer the question, say so briefly.
- Write in the same language as the question. Never write mojibake, broken characters or replacement symbols. Use plain text: no Markdown headings, bold, bullets or code fences inside strings.
- Reply with a single JSON object and nothing else: no commentary, no code fences.`;

const SCHEMA: Record<AiMode, string> = {
	overview: `JSON schema:
{"heading": string, "summary": string}
- "heading": a short title for the answer, at most 12 words or 20 Chinese characters.
- "summary": 2 to 4 sentences that directly answer the question, citing sources as [n].`,
	full: `JSON schema:
{"heading": string, "summary": string, "sections": [{"heading": string, "bullets": [{"text": string, "cites": [number]}]}]}
- "heading": a short title for the answer, at most 12 words or 20 Chinese characters.
- "summary": 2 to 4 sentences that directly answer the question, citing sources as [n].
- "sections": 3 to 5 sections; each has a short heading and 2 to 3 bullets; each bullet is one plain sentence and "cites" lists 1 or 2 source numbers from the source list.`,
};

export function buildMessages(mode: AiMode, query: string, language: string, sources: readonly PromptSource[]): ChatMessage[] {
	const list = sources
		.map((source) => `[${source.n}] ${source.title}\n    site: ${source.site}\n    url: ${source.url}\n    snippet: ${source.snippet}`)
		.join("\n");
	return [
		{ role: "system", content: `${SHARED}\n\n${SCHEMA[mode]}` },
		{ role: "user", content: `Question: ${query}\nAnswer language: ${language}\n\nSources:\n${list}` },
	];
}

export { AI_PROMPT_VERSION };
