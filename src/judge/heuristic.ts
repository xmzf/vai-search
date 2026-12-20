/**
 * The built-in judge: rules instead of a model.
 *
 * It reads a request the way a person skims it. Script and cue words say which
 * sources and time window are wanted; the best keyword query is the trimmed
 * candidate that still names the subject; relevance is how much of the
 * request's substance a hit repeats in its title and snippet. It is deliberately
 * boring, so that it is predictable, free and instant, and it is also the
 * safety net under a decision model.
 */
import type { SourceId } from "../search/sources.ts";
import { SOURCES } from "../search/sources.ts";
import { buildCandidates } from "./candidates.ts";
import type { Intent, Judge, RerankInput, SpanContext, SpanQueries } from "./judge.ts";
import { GENERIC_TIME, TIME_CUES, termWeight, tokenize } from "./tokens.ts";

/** Open-web engines are asked unless the request only makes sense elsewhere. */
const WEB_DEFAULTS: readonly SourceId[] = ["yahoo", "duckduckgo", "brave"];

interface Cue {
	source: SourceId;
	pattern: RegExp;
	weight: number;
}

/** Bilingual cue words: "this request wants this source". */
const CUES: Cue[] = [
	{ source: "hackernews", pattern: /hacker\s*news|\bhn\b|news\.ycombinator|y\s?combinator/i, weight: 0.95 },
	{ source: "boardreader", pattern: /reddit|\br\/[a-z0-9_]{2,}|论坛|\bforums?\b|贴吧|知乎|社区讨论/i, weight: 0.9 },
	{ source: "github", pattern: /github|开源|(代码)?仓库|\brepos?(itory)?\b|open[\s-]?source/i, weight: 0.9 },
	{
		source: "stackoverflow",
		pattern: /stack\s*overflow|stackexchange|报错|异常|(如何|怎么|怎样)(解决|修复|实现|配置|调试)|\bhow (do|to|can|does) (i|you|one)?\b|\b(errors?|exceptions?|traceback|debug)\b/i,
		weight: 0.8,
	},
	{ source: "mdn", pattern: /\bmdn\b|mozilla|\bjavascript\b|\bjs\b|\bcss\b|\bhtml\b|\bdom\b|web\s*api|\btypescript\b|前端|浏览器兼容/i, weight: 0.7 },
	{ source: "npm", pattern: /\bnpm\b|node(\.js)?\s*(包|package|模块|module)|js\s*(包|库|package|library|框架)|javascript\s*(library|package)/i, weight: 0.85 },
	{ source: "crates", pattern: /crates?\.io|\bcargo\b|rust\s*(crate|库|包|library)|\bcrates?\b/i, weight: 0.85 },
	{ source: "arxiv", pattern: /arxiv|论文|\bpapers?\b|preprint|综述|\bsurvey\b|学术/i, weight: 0.9 },
	{ source: "papers", pattern: /论文|文献|研究|\bresearch\b|journal|期刊|\bstudy\b|\bdoi\b/i, weight: 0.8 },
	{ source: "pubmed", pattern: /pubmed|医学|临床|生物医学|药物|疾病|medline|\bclinical\b|\bbiomedical\b/i, weight: 0.9 },
	{ source: "bingnews", pattern: /新闻|\bnews\b|头条|报道|报刊|\bpress\b|headline|breaking|快讯/i, weight: 0.85 },
	// DuckDuckGo's news and video engines work but share one request budget
	// with its web engine, which turns away a busy address: they stay below
	// the selection threshold and are searched only when asked for by name.
	{ source: "ddgnews", pattern: /新闻|\bnews\b|头条|报道|报刊|\bpress\b|headline|breaking|快讯/i, weight: 0.5 },
	{
		source: "bingimages",
		pattern: /图片|图像|照片|壁纸|配图|插图|图标|\bimages?\b|\bphotos?\b|\bpictures?\b|wallpaper|\bgifs?\b|\bicons?\b/i,
		weight: 0.85,
	},
	{ source: "openverse", pattern: /图片|图像|照片|壁纸|配图|插图|\bimages?\b|\bphotos?\b|\bpictures?\b|wallpaper|\bgifs?\b/i, weight: 0.65 },
	{ source: "commons", pattern: /图片|图像|照片|壁纸|维基共享|\bimages?\b|\bphotos?\b|\bpictures?\b|wallpaper/i, weight: 0.6 },
	{ source: "youtube", pattern: /youtube|油管|视频|\bvideos?\b|影片|讲座|\btalk?\b|film|电影|trailer|预告片/i, weight: 0.9 },
	{ source: "bingvideos", pattern: /视频|\bvideos?\b|影片|电影|trailer/i, weight: 0.75 },
	{ source: "ddgvideos", pattern: /视频|\bvideos?\b|影片|电影|trailer/i, weight: 0.5 },
	{
		source: "wikipedia",
		pattern: /wikipedia|维基|百科|是什么|什么是|是谁|简介|定义|\bwhat is\b|\bwho is\b|\bwho was\b|\bdefinition\b|\bhistory of\b|历史/i,
		weight: 0.8,
	},
];

/** Requests that only make sense on a named platform: "on GitHub", "arXiv 上". */
const EXPLICIT_SCOPE = /\b(on|from|in|at|via|using)\s+(github|reddit|hacker\s*news|hn|arxiv|youtube|wikipedia|npm|stack\s*overflow)\b|\b(github|reddit|hacker\s*news|arxiv|youtube)\s+(threads?|posts?|issues?|repos?|results?|answers?)\b|(在|去|用|从)\s*(github|reddit|hacker\s*news|hn|arxiv|youtube|油管|维基百科|wikipedia|npm)\s*上?/i;

/** Short lookups without a task word are usually about a thing, not a how-to. */
const TASK_WORDS = /how|why|tutorial|guide|install|download|setup|configure|fix|error|vs|versus|compare|price|buy|review|怎么|如何|教程|安装|下载|配置|修复|报错|对比|比较|价格|购买|评价|区别|历史|由来/;
const ENTITY_LOOKUPS = /(是什么|什么是|是谁|什么是|\bwhat is\b|\bwho is\b|\bwho was\b|简介|定义|\bdefinition\b)/i;

export class HeuristicJudge implements Judge {
	readonly id = "heuristic";

	async inferIntent({ request, candidates }: { request: string; candidates: string[] }): Promise<Intent> {
		const scores = {} as Record<SourceId, number>;
		for (const source of SOURCES) scores[source.id] = 0.05;

		let matched: Cue | undefined;
		for (const cue of CUES) {
			if (cue.pattern.test(request)) {
				scores[cue.source] = Math.max(scores[cue.source]!, cue.weight);
				if (!matched || cue.weight > matched.weight) matched = cue;
			}
		}
		// A short name without a task word is a lookup: the encyclopedia knows it.
		const words = request.trim().split(/\s+/).length;
		if (ENTITY_LOOKUPS.test(request) || (words <= 3 && !TASK_WORDS.test(request) && !matched)) {
			scores.wikipedia = Math.max(scores.wikipedia!, 0.8);
		}
		// General web pages help with nearly everything, unless the request only makes sense on a platform.
		const web = EXPLICIT_SCOPE.test(request) ? 0.3 : matched ? 0.75 : 0.9;
		for (const id of WEB_DEFAULTS) scores[id] = Math.max(scores[id]!, web);

		// A window the request names wins, the longest named. "News" and "latest"
		// only mean recent, which is about a week; no time cue wants any time.
		const named = TIME_CUES.find((cue) => cue.pattern.test(request));
		const window: Intent["window"] = named
			? { choice: named.range, confidence: 0.8 }
			: GENERIC_TIME.test(request)
				? { choice: "week", confidence: 0.7 }
				: { choice: "any", confidence: 0.9 };

		// The most trimmed candidate that still carries the subject: prefer it
		// once at least half of the request's content words survive.
		const query = pickQuery(candidates);
		const entity = pickEntity(candidates, query);
		// Without a decision model every non-URL request may get an overview; the
		// pipeline still requires enough distinct sources before one is written.
		const overview = /^https?:\/\//i.test(request.trim()) ? 0.1 : 0.7;
		return { window, sources: scores, query, entity, overview, judge: this.id };
	}

	async selectSpans({ request, sources }: SpanContext): Promise<SpanQueries> {
		// Without a model every engine gets the same keyword query; the
		// candidate builder has already dropped time words and platform names.
		const candidates = buildCandidates(request);
		const { index } = pickQuery(candidates);
		const query = candidates[index] ?? request;
		const queries: SpanQueries["queries"] = {};
		for (const source of sources) queries[source] = query;
		return { queries };
	}

	async rerank(request: string, items: RerankInput[]): Promise<Record<string, number>> {
		const { terms } = queryTerms(request);
		const total = [...terms.values()].reduce((sum, weight) => sum + weight, 0);
		const relevance: Record<string, number> = {};
		for (const item of items) {
			const title = normalizeText([item.title, item.author, item.meta?.name].filter(Boolean).join(" "));
			const body = normalizeText([
				item.snippet,
				item.publisher,
				item.meta ? Object.values(item.meta).join(" ") : "",
			].join(" "));
			// Images and videos often carry nothing but a title: no text, no judgment.
			if (!title && tokenize(body).length < 3) {
				relevance[item.id] = 0.5;
				continue;
			}
			if (total === 0) {
				relevance[item.id] = 0.5;
				continue;
			}
			let found = 0;
			for (const [term, weight] of terms) {
				if (contains(title, term)) found += weight;
				else if (contains(body, term)) found += weight * 0.75;
			}
			relevance[item.id] = Math.min(1, 0.04 + (found / total) * 1.1);
		}
		return relevance;
	}
}

/** Query terms without scaffolding, weighted by how specific they are. */
export function queryTerms(request: string): { terms: Map<string, number>; stripped: string } {
	const candidates = buildCandidates(request);
	const { index } = pickQuery(candidates);
	const stripped = candidates[index] ?? request;
	const terms = new Map<string, number>();
	for (const token of tokenize(stripped)) {
		terms.set(token, Math.max(terms.get(token) ?? 0, termWeight(token)));
	}
	return { terms, stripped };
}

function normalizeText(text: string): string {
	return text.toLowerCase();
}

function contains(haystack: string, term: string): boolean {
	if (!haystack) return false;
	// Short Latin words must stand alone: "go" is not "google".
	if (/^[a-z0-9]{2}$/i.test(term)) return new RegExp(`(^|[^a-z0-9])${term}($|[^a-z0-9])`, "i").test(haystack);
	return haystack.includes(term.toLowerCase());
}

/**
 * The best keyword query among the candidates: the most trimmed one that
 * still keeps at least half of the request's content words (and never drops
 * to nothing).
 */
export function pickQuery(candidates: string[]): { index: number; confidence: number } {
	if (candidates.length <= 1) return { index: 0, confidence: 1 };
	const original = tokenize(candidates[0]!);
	const needed = Math.max(1, Math.ceil(original.length / 2));
	for (let index = candidates.length - 1; index >= 1; index -= 1) {
		const kept = tokenize(candidates[index]!);
		if (kept.length >= needed && kept.length > 0) return { index, confidence: 0.7 };
	}
	return { index: 0, confidence: 0.6 };
}

/** The shortest candidate that is still a full name: what a catalogue would index. */
function pickEntity(candidates: string[], query: { index: number; confidence: number }): { index: number; confidence: number } {
	if (candidates.length <= 1) return { index: 0, confidence: 1 };
	const last = candidates[candidates.length - 1]!;
	const tokens = tokenize(last);
	if (tokens.length > 0 && tokens.length <= tokenize(candidates[query.index]!).length) {
		return { index: candidates.length - 1, confidence: 0.6 };
	}
	return query;
}
