/**
 * Chinese text in the script a reader asked for. Wikipedia and Wikidata keep
 * their Chinese in the script each editor wrote it in, but Wikipedia converts
 * page text on request — and handed a few lines to parse, converts those too.
 */
import { fetchJson } from "./fetch.ts";
import { decodeEntities, normalizeWhitespace } from "./text.ts";

/** Whether a language tag asks for simplified characters, the way mainland readers write. */
export function simplifiedChinese(language: string): boolean {
	return language.slice(0, 2).toLowerCase() === "zh" && !/hant|tw|hk|mo/i.test(language);
}

/**
 * The same lines in simplified Chinese, keyed by the line each came from.
 * One paragraph per line, so one request is enough for a whole card or lane.
 * A parse that does not come back one paragraph per line says nothing about
 * which answer is whose, and converts nothing.
 */
export async function toSimplified(lines: string[], signal?: AbortSignal): Promise<Map<string, string>> {
	const unique = [...new Set(lines.map((line) => normalizeWhitespace(line)).filter(Boolean))];
	if (unique.length === 0) return new Map();
	const params = new URLSearchParams({
		action: "parse",
		format: "json",
		formatversion: "2",
		contentmodel: "wikitext",
		text: unique.join("\n\n"),
		prop: "text",
		variant: "zh-cn",
		disablelimitreport: "1",
		disableeditsection: "1",
		disabletoc: "1",
		wrapoutputclass: "",
	});
	const body = await fetchJson<{ parse?: { text?: string } }>(`https://zh.wikipedia.org/w/api.php?${params}`, {
		headers: { "accept-language": "zh-CN,zh;q=0.9" },
		signal,
		timeoutMs: 4_000,
	});
	const paragraphs = [...(body.parse?.text ?? "").matchAll(/<p>([\s\S]*?)<\/p>/g)].map((match) => paragraph(match[1] ?? ""));
	if (paragraphs.length !== unique.length) return new Map();
	return new Map(unique.map((line, index) => [line, paragraphs[index]!]));
}

/** The words of one parsed paragraph, without what the parser put around them. */
function paragraph(html: string): string {
	return normalizeWhitespace(decodeEntities(html.replace(/<[^>]+>/g, "")));
}
