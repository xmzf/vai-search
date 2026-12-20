/**
 * Keyword-query candidates built from a natural-language request.
 *
 * A judge selects, it does not generate: code proposes a few trimmed versions
 * of the request and the judge picks the one most likely to work as an engine
 * query. Candidate 0 is always the untouched request.
 *
 * Adapted from Jev Search (https://github.com/superagents-lab/jev-search),
 * MIT License, Copyright (c) 2026 Search1API; phrases for Chinese requests added.
 */

const TIME_PHRASES = [
	/\b(in|over|during|from|within)\s+the\s+(last|past)\s+(\d+|few|couple of)?\s*(hours?|days?|weeks?|months?|years?)\b/gi,
	/\b(last|past)\s+(\d+|few|couple of)?\s*(hours?|days?|weeks?|months?|years?)\b/gi,
	/\b(today|yesterday|tonight|this\s+(week|month|year|morning)|last\s+(week|month|night|year)|right\s+now|lately|recently|recent|latest|newest|breaking)\b/gi,
	/(最近|近期)([一二三两几\d]+[天周月小时个年]*)?|今天|今日|昨天|本周|这周|上周|这个月|本月|上个月|今年|去年|过去[一二三两几\d]+[天周月小时个年]*|近[一二三两几\d]+[天周月小时个年]*|24\s*小时|这?\d+\s*[天周月小时年]/g,
];

const SOURCE_PHRASES = [
	/\b(on|from|in|at|via|over on|using|through)\s+(hacker\s*news|hn|reddit|github|stack\s*overflow|arxiv|youtube|wikipedia|brave|duckduckgo|yahoo|npm)\b/gi,
	/\b(hacker\s*news|hn|reddit|github|stack\s*overflow|arxiv|youtube|wikipedia|npm)\s+(threads?|posts?|discussions?|comments?|issues?|repos?|repositories|users?|people|results?|answers?)\b/gi,
	/(在|去|用|从)?(hacker\s*news|hn|reddit|github|stack\s*overflow|arxiv|youtube|油管|维基百科|wikipedia|npm)\s*上?(搜|查|找)?/gi,
];

const FILLER_PHRASES = [
	/^(what\s+(are|is)\s+(people|everyone|folks|devs|developers|the\s+community)\s+(saying|thinking|talking)\s+about)\s+/i,
	/^(what('s| is| has been)\s+(new|happening|going\s+on|the\s+news)\s+(with|about|on|around|for))\s+/i,
	/^(any\s+(news|updates?|discussion|chatter|talk)\s+(on|about|around))\s+/i,
	/^(show\s+me|find\s+me|find|search\s+for|search|look\s+up|look\s+for|give\s+me|tell\s+me\s+about|i\s+want\s+to\s+(see|know|find))\s+/i,
	/^(discussions?|threads?|posts?|news|updates?|reactions?|opinions?|takes?|pictures?|images?|photos?|videos?|papers?|research)\s+(about|on|for|of|around|regarding)\s+/i,
	/^the\s+(discussions?|threads?|posts?|news|updates?|reactions?|opinions?|takes?|pictures?|images?|photos?|videos?|papers?|research)\s+(about|on|for|of|around|regarding)\s+/i,
	/^(帮我|请|给我|我想|我要)?(找找|找一下|找|搜索|搜一下|搜|查一下|查查|查|看看|看一下|了解一下)\s*/,
	/^(大家|开发者|社区|网友)(怎么看|在讨论|对.*的看法|怎么说|评价)\s*/,
	/^(关于|有关)\s*/,
];

const TRAILING_FILLER = [
	/\s+(discussions?|threads?|posts?|news|updates?|reactions?|opinions?|takes?|chatter)\s*[?!.]*$/i,
	/\s*(的讨论|的新闻|的动态|怎么样|如何|吗|呢)\s*[?？。!]*$/,
];

/**
 * Question scaffolding and function words. A candidate with these removed
 * gives engines a keyword query instead of a sentence.
 */
const FUNCTION_WORDS = new Set([
	"who", "what", "when", "where", "which", "why", "how", "whom", "whose",
	"is", "are", "was", "were", "be", "been", "do", "does", "did", "has", "have", "had",
	"the", "a", "an", "of", "in", "on", "at", "to", "for", "with", "about", "from", "by",
	"and", "or", "it", "its", "this", "that", "these", "those", "there", "their", "them", "they",
	"me", "my", "i", "we", "our", "you", "your", "can", "could", "should", "would", "will",
	"please", "some", "any", "all", "much", "many", "up", "out", "into", "over",
	"的", "了", "是", "在", "我", "有", "和", "就", "不", "人", "都", "也", "很", "到", "说", "要",
	"去", "你", "会", "着", "没有", "看", "好", "自己", "这", "那", "他", "她", "它", "们", "与", "及",
	"或", "等", "吗", "呢", "吧", "啊", "呀", "请", "一个", "一下", "什么", "怎么", "如何", "哪些", "哪个",
]);

const LETTERS = /[^\p{L}\p{N}.+#-]/gu;

/** Content words only: what is left after function words are dropped. */
function contentWords(text: string): string {
	return text
		.split(/\s+/)
		.filter((word) => word && !FUNCTION_WORDS.has(word.toLowerCase().replace(LETTERS, "")))
		.join(" ");
}

/**
 * Capitalised words and version-like tokens, in order: the closest a regex
 * gets to "the thing being asked about". Used as the lookup key for
 * catalogue engines (Wikipedia) when the judge agrees it is the entity.
 */
function properNouns(text: string): string {
	return text
		.split(/\s+/)
		.map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}.+#]+$/gu, ""))
		.filter((word) => word && !FUNCTION_WORDS.has(word.toLowerCase()) && (/^\p{Lu}/u.test(word) || /\d/.test(word)))
		.join(" ");
}

function tidy(text: string): string {
	return text
		.replace(/\s{2,}/g, " ")
		.replace(/^[\s,，:：\-–的]+|[\s,，:：\-–?？!！.。]+$/g, "")
		.trim();
}

/** Candidate 0 is the request as typed; later candidates drop more scaffolding. */
export function buildCandidates(request: string): string[] {
	const original = tidy(request);
	let stripped = original;
	for (const pattern of [...TIME_PHRASES, ...SOURCE_PHRASES]) {
		stripped = stripped.replace(pattern, " ");
	}
	stripped = tidy(stripped);
	for (const pattern of FILLER_PHRASES) stripped = tidy(stripped.replace(pattern, ""));
	for (const pattern of TRAILING_FILLER) stripped = tidy(stripped.replace(pattern, ""));

	const candidates = [original];
	if (stripped && stripped.toLowerCase() !== original.toLowerCase()) {
		candidates.push(stripped);
	}
	const push = (value: string) => {
		if (value && !candidates.some((candidate) => candidate.toLowerCase() === value.toLowerCase())) {
			candidates.push(value);
		}
	};
	push(tidy(contentWords(stripped || original)));
	push(tidy(properNouns(stripped || original)));
	return candidates;
}
