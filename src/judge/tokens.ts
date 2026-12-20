/**
 * Tokenizer for lexical relevance. One token per word for alphabetic scripts,
 * dictionary words for Chinese, with a bigram fallback when the runtime has no
 * segmenter. Function words are dropped: they say nothing about the subject.
 */
import type { TimeRange } from "../search/types.ts";

const ENGLISH_STOPWORDS = new Set([
	"a", "an", "the", "and", "or", "but", "if", "then", "than", "so", "because", "as", "of", "at", "by",
	"for", "with", "about", "against", "between", "into", "through", "during", "before", "after", "above",
	"below", "to", "from", "up", "down", "in", "out", "on", "off", "over", "under", "again", "further",
	"is", "are", "was", "were", "be", "been", "being", "have", "has", "had", "having", "do", "does", "did",
	"doing", "will", "would", "shall", "should", "can", "could", "may", "might", "must", "i", "me", "my",
	"we", "our", "you", "your", "he", "him", "his", "she", "her", "it", "its", "they", "them", "their",
	"this", "that", "these", "those", "what", "which", "who", "whom", "whose", "when", "where", "why",
	"how", "all", "any", "both", "each", "few", "more", "most", "other", "some", "such", "no", "nor", "not",
	"only", "own", "same", "too", "very", "just", "also", "there", "here", "search", "find", "look", "get",
	"new", "latest", "recent", "best", "top", "free", "online", "about", "please", "show", "tell",
]);

const CHINESE_STOPWORDS = new Set([
	"的", "了", "是", "在", "我", "有", "和", "就", "不", "人", "都", "一", "一个", "上", "也", "很", "到",
	"说", "要", "去", "你", "会", "着", "没有", "看", "好", "自己", "这", "那", "他", "她", "它", "们", "与",
	"及", "或", "等", "吗", "呢", "吧", "啊", "呀", "请", "什么", "怎么", "如何", "哪些", "哪个", "还是",
	"以及", "因为", "所以", "但是", "可以", "这个", "那个", "一下", "一些", "关于", "搜索", "查找", "最新",
	"最近", "推荐", "最好", "免费", "在线",
]);

const HAN = /^\p{Script=Han}+$/u;
const segmenter = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "word" }) : undefined;

function hanTokens(run: string): string[] {
	const words: string[] = [];
	if (segmenter) {
		for (const part of segmenter.segment(run)) {
			// A single character is too ambiguous to match on unless it is the whole run.
			if (!part.isWordLike || (part.segment.length === 1 && run.length > 1)) continue;
			words.push(part.segment);
		}
	}
	return words.length > 0 ? words : bigrams(run);
}

function bigrams(run: string): string[] {
	const chars = [...run];
	if (chars.length === 1) return chars;
	const grams: string[] = [];
	for (let i = 0; i + 1 < chars.length; i += 1) grams.push(chars[i]! + chars[i + 1]!);
	return grams;
}

/** Splits text into indexable tokens: lowercase words and Chinese words. */
export function tokenize(text: string): string[] {
	const tokens: string[] = [];
	// Runs of letters/digits (incl. Kana, Hangul, Cyrillic...) versus runs of Han characters.
	const pieces = text.toLowerCase().match(/\p{Script=Han}+|[\p{L}\p{N}.+#']+/gu) ?? [];
	for (const piece of pieces) {
		if (HAN.test(piece)) {
			for (const token of hanTokens(piece)) {
				if (!CHINESE_STOPWORDS.has(token)) tokens.push(token);
			}
			continue;
		}
		const word = piece.replace(/^[.']|['.]+$/g, "");
		if (word.length < 2 || ENGLISH_STOPWORDS.has(word)) continue;
		tokens.push(word);
	}
	return tokens;
}

/** Tokens with duplicates removed and counted: `Map(token, count)`. */
export function countTokens(tokens: string[]): Map<string, number> {
	const counts = new Map<string, number>();
	for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
	return counts;
}

/** How much a query term matters when deciding whether a hit is on topic. */
export function termWeight(token: string): number {
	if (/^\d/.test(token)) return 1.3; // versions and numbers are specific
	if (/\p{Script=Han}/u.test(token)) return token.length >= 2 ? 1.2 : 0.6;
	if (token.length <= 2) return 0.5;
	if (token.length >= 8 || /[.#]/.test(token)) return 1.4; // identifiers, long technical words
	return 1;
}

/** Time windows a request names outright, longest first. */
export const TIME_CUES: { range: TimeRange; pattern: RegExp }[] = [
	{
		range: "year",
		pattern: /(过去|最近|近)[一两二三四五六七八九十几\d]*年|今年|去年|\b(in|over|during)\s+the\s+(last|past)\s+(\d+|few|couple\s+of)?\s*years?\b|\b(last|this|past)\s+year\b/gi,
	},
	{
		range: "month",
		pattern: /(过去|最近|近)[一两二三四五六七八九十\d]+(个)?月|这个月|本月|上个月|近几个月|\b(in|over|during)\s+the\s+(last|past)\s+(\d+|few|couple\s+of)?\s*months?\b|\b(last|this|past)\s+month\b/gi,
	},
	{
		range: "week",
		pattern: /(过去|最近|近)[一两二三四五六七八九十\d]+(天|周|星期)|本周|这周|上周|这个星期|上个星期|\b(in|over|during)\s+the\s+(last|past)\s+(\d+|few|couple\s+of|seven)?\s*(days?|weeks?)\b|\b(last|this|past)\s+(week|seven\s+days)\b/gi,
	},
	{
		range: "day",
		pattern: /(过去|最近|近)[一二两三四五六七八九十\d]+(个)?(小时|天)|今天|今日|昨天|24\s*小时|\b(in|over|during)\s+the\s+(last|past)\s+(\d+|few|couple\s+of|24)?\s*hours?\b|\b(today|yesterday|tonight|just\s+now|right\s+now|breaking)\b|\blast\s+(24\s*hours|night|day)\b/gi,
	},
];

/** Words that ask for something recent without saying how recent; about a week is meant. */
export const GENERIC_TIME = /\brecent(ly)?\b|\blatest\b|\bnews\b|新闻|资讯/i;
