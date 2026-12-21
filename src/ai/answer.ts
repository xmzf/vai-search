/**
 * The AI answer format, in one place: what the language model is asked to
 * write, what the Worker sends to the page, and what the cache stores.
 *
 * Versioning: `AI_PROMPT_VERSION` names the instructions given to the model
 * (it is written into every answer and the cache key, so changing the prompt
 * starts a fresh cache); `AI_ANSWER_VERSION` names this shape.
 *
 * Model draft (JSON only):
 *   overview: { "heading": string, "summary": string }
 *   full:     { "heading": string, "summary": string,
 *               "sections": [{ "heading": string,
 *                              "bullets": [{ "text": string, "cites": number[] }] }] }
 *
 * `summary` cites sources inline as [n]; `bullets[].cites` lists source numbers.
 * Numbers index the grounding list handed to the model (1..N). The model never
 * writes a URL: the Worker maps numbers back to real result rows here, so a
 * made-up citation cannot turn into a link, and out-of-range markers are
 * dropped before the answer is stored.
 */
import { OFF_TOPIC, canonicalUrl, compareItems, type RankedItem } from "../search/rank.ts";
import { hostOf, truncate } from "../search/text.ts";

export const AI_PROMPT_VERSION = "v8";
export const AI_ANSWER_VERSION = 1;

export type AiMode = "overview" | "full";

/** A source as the answer cites it; `n` matches the [n] markers in the text. */
export interface AiSource {
	n: number;
	title: string;
	url: string;
	host: string;
	site: string;
	icon?: string | null;
}

export interface AiBullet {
	text: string;
	cites: number[];
}

export interface AiSection {
	heading: string;
	bullets: AiBullet[];
}

export interface AiAnswer {
	version: number;
	prompt: string;
	mode: AiMode;
	heading: string;
	summary: string;
	/** Empty for an overview. */
	sections: AiSection[];
	sources: AiSource[];
	model: string;
	generatedAt: number;
	cached?: boolean;
}

/** What a half-streamed answer looks like on the way to `AiAnswer`. */
export interface PartialAnswer {
	heading: string;
	summary: string;
	sections: AiSection[];
	sources: AiSource[];
}

/** A draft after cleanup: only sources that exist in `1..maxSources` remain. */
export interface NormalisedDraft {
	heading: string;
	summary: string;
	summaryCites: number[];
	sections: AiSection[];
}

const CITATION_PART = /\[\s*\d+\s*\]|【\s*\d+\s*】/g;
const CODE_SEGMENT = /(```[\s\S]*?(?:```|$)|`[^`\n]*`)/;

/** Single-line title text: strips inline Markdown markers and collapses whitespace. */
export function plainHeading(value: unknown, max: number): string {
	if (typeof value !== "string") return "";
	const text = value
		.replace(/\r\n?/g, "\n")
		.replace(/\*\*([^*]+)\*\*/g, "$1")
		.replace(/__([^_]+)__/g, "$1")
		.replace(/`([^`]+)`/g, "$1")
		.replace(/^\s{0,3}(?:#{1,6}\s+|[-*•]\s+)/gm, "")
		.replace(/\s+/g, " ")
		.trim();
	return truncate(text, max);
}

/** Prose for summary and bullets: keeps Markdown, code blocks and line breaks. */
export function richText(value: unknown, max: number): string {
	if (typeof value !== "string") return "";
	let text = value.replace(/\r\n?/g, "\n").replace(/\u0000/g, "").trim();
	if (text.length > max) text = `${text.slice(0, max).trimEnd()}…`;
	return text;
}

/**
 * Keeps only valid citation markers, normalised to `[n]`. Code fences and
 * inline code are left untouched, so `[1]` inside code stays literal.
 */
export function normaliseCitations(text: string, maxSources: number): { text: string; cites: number[] } {
	const cites = new Set<number>();
	const parts = text.split(CODE_SEGMENT);
	const cleaned = parts.map((part, index) => {
		// The capturing group in CODE_SEGMENT puts code segments at odd indices.
		if (index % 2 === 1) return part;
		return part
			.replace(CITATION_PART, (match) => {
				const n = Number(/\d+/.exec(match)?.[0]);
				if (Number.isInteger(n) && n >= 1 && n <= maxSources) {
					cites.add(n);
					return `[${n}]`;
				}
				return "";
			})
			.replace(/[ \t]+([.,;:!?，。；：！？])/g, "$1")
			.replace(/[ \t]{2,}/g, " ");
	});
	return { text: cleaned.join("").trim(), cites: [...cites].sort((a, b) => a - b) };
}

/**
 * Pulls the first balanced JSON object out of a model reply, even when it is
 * wrapped in code fences or its strings hold code blocks with braces.
 */
export function parseJsonObject(text: string): unknown {
	const start = text.indexOf("{");
	if (start === -1) return null;
	let depth = 0;
	let inString = false;
	let escaped = false;
	for (let index = start; index < text.length; index += 1) {
		const ch = text[index]!;
		if (inString) {
			if (escaped) escaped = false;
			else if (ch === "\\") escaped = true;
			else if (ch === '"') inString = false;
			continue;
		}
		if (ch === '"') inString = true;
		else if (ch === "{") depth += 1;
		else if (ch === "}") {
			depth -= 1;
			if (depth === 0) {
				try {
					return JSON.parse(text.slice(start, index + 1));
				} catch {
					return null;
				}
			}
		}
	}
	return null;
}

/** Checks and cleans a model's draft against the number of sources it was given. */
export function normaliseDraft(raw: unknown, maxSources: number, mode: AiMode): NormalisedDraft | null {
	if (!raw || typeof raw !== "object") return null;
	const record = raw as Record<string, unknown>;
	const heading = plainHeading(record.heading, 80);
	const summary = normaliseCitations(richText(record.summary, 8000), maxSources);
	if (!summary.text) return null;

	const sections: AiSection[] = [];
	if (mode === "full" && Array.isArray(record.sections)) {
		for (const entry of record.sections.slice(0, 5)) {
			if (!entry || typeof entry !== "object") continue;
			const section = entry as Record<string, unknown>;
			const sectionHeading = plainHeading(section.heading, 80);
			const rawBullets = Array.isArray(section.bullets) ? section.bullets : Array.isArray(section.points) ? section.points : [];
			const bullets: AiBullet[] = [];
			for (const entryBullet of rawBullets.slice(0, 4)) {
				if (!entryBullet || typeof entryBullet !== "object") continue;
				const bullet = entryBullet as Record<string, unknown>;
				const cleaned = normaliseCitations(richText(bullet.text, 4000), maxSources);
				const cites = new Set<number>(cleaned.cites);
				if (Array.isArray(bullet.cites)) {
					for (const value of bullet.cites) {
						if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= maxSources) cites.add(value);
					}
				}
				if (!cleaned.text) continue;
				bullets.push({ text: cleaned.text, cites: [...cites].sort((a, b) => a - b) });
			}
			if (sectionHeading && bullets.length > 0) sections.push({ heading: sectionHeading, bullets });
		}
	}
	return { heading, summary: summary.text, summaryCites: summary.cites, sections };
}

/**
 * Resolves the cited numbers against the grounding rows. Returns null when the
 * draft cites nothing valid: an answer without sources is not shown.
 */
export function buildAnswer(
	draft: NormalisedDraft,
	mode: AiMode,
	items: readonly RankedItem[],
	model: string,
	now: number,
): AiAnswer | null {
	const used = new Set<number>(draft.summaryCites);
	for (const section of draft.sections) {
		for (const bullet of section.bullets) {
			for (const n of bullet.cites) used.add(n);
		}
	}
	if (used.size === 0) return null;

	const sources: AiSource[] = [];
	for (const n of [...used].sort((a, b) => a - b)) {
		const item = items[n - 1];
		if (!item) continue;
		sources.push(sourceOf(item, n));
	}
	if (sources.length === 0) return null;

	return {
		version: AI_ANSWER_VERSION,
		prompt: AI_PROMPT_VERSION,
		mode,
		heading: draft.heading,
		summary: draft.summary,
		sections: mode === "full" ? draft.sections : [],
		sources,
		model,
		generatedAt: now,
	};
}

/** One grounding row as a numbered source. */
export function sourceOf(item: RankedItem, n: number): AiSource {
	const host = hostOf(item.url);
	return {
		n,
		title: truncate(item.title || host || "source", 160),
		url: item.url,
		host,
		site: item.publisher || host || "source",
		icon: item.icon ?? null,
	};
}

/** Every grounding row by number, used for live partial answers. */
export function allSources(items: readonly RankedItem[]): AiSource[] {
	return items.map((item, index) => sourceOf(item, index + 1));
}

const TEXT_KINDS = new Set(["web", "news", "paper", "code", "reference", "discussion"]);

/**
 * The rows worth showing the model: on-topic text pages, no near-duplicates,
 * at most two per site before filling up, best first, at most `limit`.
 */
export function pickSources(items: readonly RankedItem[], limit = 8): RankedItem[] {
	const ordered = [...items].sort((a, b) => compareItems(a, b, "best"));
	const seen = new Set<string>();
	const perHost = new Map<string, number>();
	const picked: RankedItem[] = [];
	const pass = (cap: number) => {
		for (const item of ordered) {
			if (picked.length >= limit) return;
			if (!TEXT_KINDS.has(item.kind)) continue;
			if (item.ranked && item.relevance < OFF_TOPIC) continue;
			if (!/^https?:\/\//i.test(item.url)) continue;
			const key = canonicalUrl(item.url);
			if (seen.has(key)) continue;
			const host = hostOf(item.url).toLowerCase();
			const count = perHost.get(host) ?? 0;
			if (count >= cap) continue;
			seen.add(key);
			perHost.set(host, count + 1);
			picked.push(item);
		}
	};
	pass(2);
	pass(limit);
	return picked;
}
