/**
 * Where a search can look. A source is one place the user can name or switch
 * off (Yahoo! JAPAN, arXiv, YouTube); a vertical is a tab that groups sources
 * (web, news, images, videos, scholar, code). "all" lets the judge pick.
 *
 * Every source is free, needs no API key, and is not a domestic Chinese
 * service. `sxng` lists SearXNG engine names served by the VPS backend;
 * `direct` is an engine whose page the Worker parses itself. Each source
 * declares which transport is known to work for it; see deploy/vps/settings.yml
 * for the per-engine health notes behind those choices.
 */
import type { ResultKind, TimeRange } from "./types.ts";

export type VerticalId = "all" | "web" | "news" | "images" | "videos" | "scholar" | "code";
export type TabId = Exclude<VerticalId, "all">;

export type SourceId =
	| "yahoo"
	| "duckduckgo"
	| "brave"
	| "mwmbl"
	| "boardreader"
	| "wikipedia"
	| "hackernews"
	| "bingnews"
	| "ddgnews"
	| "bingimages"
	| "openverse"
	| "commons"
	| "youtube"
	| "bingvideos"
	| "ddgvideos"
	| "arxiv"
	| "papers"
	| "pubmed"
	| "github"
	| "stackoverflow"
	| "mdn"
	| "npm"
	| "crates";

export type DirectEngineId = "yahoo" | "wikipedia" | "hackernews" | "npm";

/**
 * Direct engines whose pages turn Cloudflare's network away, so the VPS
 * gateway fetches them (see its allow-list) and the Worker only parses.
 */
export const GATEWAY_ENGINES: readonly DirectEngineId[] = ["yahoo"];

export interface Source {
	id: SourceId;
	/** Brand name; never translated. */
	label: string;
	vertical: TabId;
	kind: ResultKind;
	/** SearXNG engine names on the VPS backend. */
	sxng?: readonly string[];
	/** A page the Worker parses itself when set; see `GATEWAY_ENGINES` for who fetches it. */
	direct?: DirectEngineId;
	/** Searched by its own tab unless the user narrows the choice. */
	defaultOn: boolean;
	/** False for engines that cannot limit results to a time window. */
	timeFilter: boolean;
	/** The configured engine forwards SearXNG's explicit-content setting. */
	safeSearch?: true;
	/** Wants the bare name of the thing asked about (catalogue lookups). */
	entityQuery?: boolean;
	home: string;
	/** Plain-language description handed to the judge. */
	description: string;
	/** Yes/no question the judge answers to decide whether this source is wanted. */
	ask: { question: string; yes: string; no: string };
	/** How requests name this place as a place to search. */
	scopeNames: readonly string[];
	/** What makes the best query for this source, for the judge. */
	note: string;
}

const WEB_NOTE =
	"Retrieve general web pages for the request. Select the complete subject and task, without words that only describe where or when to search.";
const GENERAL_ASK = {
	question: "Would general web pages (news, articles, blogs, docs) help answer this request?",
	yes: "The request is a general question, or asks for news, articles, coverage, docs or blog posts",
	no: "The request only makes sense on a specific platform such as GitHub, Stack Overflow, arXiv, YouTube or Wikipedia",
} as const;

export const SOURCES: readonly Source[] = [
	// --- web ---
	{
		id: "yahoo",
		label: "Yahoo! JAPAN",
		vertical: "web",
		kind: "web",
		direct: "yahoo",
		defaultOn: true,
		timeFilter: true,
		home: "https://search.yahoo.co.jp",
		description: "Yahoo! JAPAN web results: the open web ranked by a major search index, with direct links",
		ask: GENERAL_ASK,
		scopeNames: ["Yahoo", "Yahoo Japan", "ヤフー"],
		note: WEB_NOTE,
	},
	{
		id: "duckduckgo",
		label: "DuckDuckGo",
		vertical: "web",
		kind: "web",
		sxng: ["duckduckgo"],
		defaultOn: true,
		timeFilter: true,
		safeSearch: true,
		home: "https://duckduckgo.com",
		description: "DuckDuckGo web results: news sites, blogs, documentation, anything on the open web",
		ask: GENERAL_ASK,
		scopeNames: ["DuckDuckGo"],
		note: WEB_NOTE,
	},
	{
		id: "brave",
		label: "Brave Search",
		vertical: "web",
		kind: "web",
		sxng: ["brave"],
		defaultOn: true,
		timeFilter: true,
		safeSearch: true,
		home: "https://search.brave.com",
		description: "Brave Search web results: a second, independent index of the open web",
		ask: GENERAL_ASK,
		scopeNames: ["Brave"],
		note: WEB_NOTE,
	},
	{
		id: "mwmbl",
		label: "Mwmbl",
		vertical: "web",
		kind: "web",
		sxng: ["mwmbl"],
		defaultOn: false,
		timeFilter: false,
		home: "https://mwmbl.org",
		description: "Mwmbl web results: a small, independent, community-built index",
		ask: GENERAL_ASK,
		scopeNames: ["Mwmbl"],
		note: WEB_NOTE,
	},
	{
		id: "boardreader",
		label: "BoardReader",
		vertical: "web",
		kind: "discussion",
		sxng: ["boardreader"],
		defaultOn: false,
		timeFilter: false,
		home: "https://boardreader.com",
		description: "Forum threads and discussion posts indexed by BoardReader",
		ask: {
			question: "Would forum discussions fit this request?",
			yes: "The request names Reddit or a forum, or asks what people are saying, their experiences, recommendations, opinions or discussion",
			no: "The request is a factual lookup or asks for official sources, code, papers or videos",
		},
		scopeNames: ["Reddit", "BoardReader", "论坛"],
		note: "Retrieve discussion posts. Select the subject and the experience, comparison or opinion wanted, not the platform name.",
	},
	{
		id: "wikipedia",
		label: "Wikipedia",
		vertical: "web",
		kind: "reference",
		direct: "wikipedia",
		defaultOn: true,
		timeFilter: false,
		entityQuery: true,
		home: "https://www.wikipedia.org",
		description: "Encyclopedia articles on Wikipedia",
		ask: {
			question: "Is the user asking for encyclopedic facts, definitions, background or history?",
			yes: "The request asks what or who something is, how it works, its history or background facts",
			no: "The request asks for opinions, recent news, code, papers or videos",
		},
		scopeNames: ["Wikipedia", "维基百科", "ウィキペディア", "위키백과"],
		note: "Retrieve the exact encyclopedic entity/work page in the request language. Select the complete entity or work name and necessary disambiguation. A question about history or authorship can be answered by the entity page; omit question wording when that would impair exact-page lookup.",
	},
	{
		id: "hackernews",
		label: "Hacker News",
		vertical: "web",
		kind: "discussion",
		direct: "hackernews",
		defaultOn: false,
		timeFilter: true,
		home: "https://news.ycombinator.com",
		description: "Hacker News threads and comments",
		ask: {
			question: "Would Hacker News threads fit this request?",
			yes: "The request names Hacker News or HN, or asks what developers or the tech community are saying, their reactions, opinions or discussion about a technical topic",
			no: "The request is a factual lookup, or is about something outside technology and startups",
		},
		scopeNames: ["Hacker News", "HackerNews", "HN"],
		note: "Retrieve Hacker News threads. Select the technical subject and what is being discussed, not request scaffolding.",
	},

	// --- news ---
	{
		id: "bingnews",
		label: "Bing News",
		vertical: "news",
		kind: "news",
		sxng: ["bing news"],
		defaultOn: true,
		timeFilter: true,
		home: "https://www.bing.com/news",
		description: "News reports and press coverage from Bing News",
		ask: {
			question: "Does the request ask for news, current events or recent coverage?",
			yes: "The request mentions news, reports, the latest developments, or names a recent event",
			no: "The request is evergreen: definitions, code, papers, opinions",
		},
		scopeNames: ["Bing News", "新闻", "news"],
		note: "Retrieve news reports. Select the event or topic being covered, without the word news.",
	},
	{
		id: "ddgnews",
		label: "DuckDuckGo News",
		vertical: "news",
		kind: "news",
		sxng: ["duckduckgo news"],
		defaultOn: false,
		timeFilter: false,
		safeSearch: true,
		home: "https://duckduckgo.com",
		description: "News reports and press coverage from DuckDuckGo News",
		ask: {
			question: "Does the request ask for news, current events or recent coverage?",
			yes: "The request mentions news, reports, the latest developments, or names a recent event",
			no: "The request is evergreen: definitions, code, papers, opinions",
		},
		scopeNames: ["DuckDuckGo News", "新闻", "news"],
		note: "Retrieve news reports. Select the event or topic being covered, without the word news.",
	},

	// --- images ---
	{
		id: "bingimages",
		label: "Bing Images",
		vertical: "images",
		kind: "image",
		sxng: ["bing images"],
		defaultOn: true,
		timeFilter: false,
		safeSearch: true,
		entityQuery: true,
		home: "https://www.bing.com/images",
		description: "Images and photos from Bing Images",
		ask: {
			question: "Is the user looking for pictures?",
			yes: "The request mentions images, photos, pictures, wallpapers, illustrations or icons",
			no: "The request wants text, code, papers or videos",
		},
		scopeNames: ["Bing Images"],
		note: "Retrieve images. Select the thing to see, as a short noun phrase.",
	},
	{
		id: "openverse",
		label: "Openverse",
		vertical: "images",
		kind: "image",
		sxng: ["openverse"],
		defaultOn: true,
		timeFilter: false,
		entityQuery: true,
		home: "https://openverse.org",
		description: "Openly licensed images from Openverse (Flickr, Wikimedia, museums and more)",
		ask: {
			question: "Is the user looking for pictures?",
			yes: "The request mentions images, photos, pictures, wallpapers, illustrations or icons",
			no: "The request wants text, code, papers or videos",
		},
		scopeNames: ["Openverse"],
		note: "Retrieve images. Select the thing to see, as a short noun phrase.",
	},
	{
		id: "commons",
		label: "Wikimedia Commons",
		vertical: "images",
		kind: "image",
		sxng: ["wikicommons.images"],
		defaultOn: true,
		timeFilter: false,
		entityQuery: true,
		home: "https://commons.wikimedia.org",
		description: "Freely licensed images from Wikimedia Commons",
		ask: {
			question: "Is the user looking for pictures?",
			yes: "The request mentions images, photos, pictures, wallpapers, illustrations or icons",
			no: "The request wants text, code, papers or videos",
		},
		scopeNames: ["Wikimedia Commons", "Commons"],
		note: "Retrieve images. Select the thing to see, as a short noun phrase.",
	},

	// --- videos ---
	{
		id: "youtube",
		label: "YouTube",
		vertical: "videos",
		kind: "video",
		sxng: ["youtube"],
		defaultOn: true,
		timeFilter: true,
		home: "https://www.youtube.com",
		description: "Videos on YouTube",
		ask: {
			question: "Is the user asking for videos?",
			yes: "The request mentions videos, YouTube, talks, tutorials to watch, or channels",
			no: "The request is not about video content",
		},
		scopeNames: ["YouTube", "油管"],
		note: "Retrieve videos for the request. Select the complete subject and the kind of video wanted (tutorial, review, talk).",
	},
	{
		id: "bingvideos",
		label: "Bing Videos",
		vertical: "videos",
		kind: "video",
		sxng: ["bing videos"],
		defaultOn: true,
		timeFilter: true,
		safeSearch: true,
		home: "https://www.bing.com/videos",
		description: "Videos from many sites via Bing Videos",
		ask: {
			question: "Is the user asking for videos?",
			yes: "The request mentions videos, talks, tutorials to watch, or channels",
			no: "The request is not about video content",
		},
		scopeNames: ["Bing Videos"],
		note: "Retrieve videos for the request. Select the complete subject and the kind of video wanted (tutorial, review, talk).",
	},
	{
		id: "ddgvideos",
		label: "DuckDuckGo Video",
		vertical: "videos",
		kind: "video",
		sxng: ["duckduckgo videos"],
		defaultOn: false,
		timeFilter: false,
		safeSearch: true,
		home: "https://duckduckgo.com",
		description: "Videos from many sites via DuckDuckGo Video",
		ask: {
			question: "Is the user asking for videos?",
			yes: "The request mentions videos, talks, tutorials to watch, or channels",
			no: "The request is not about video content",
		},
		scopeNames: ["DuckDuckGo Video"],
		note: "Retrieve videos for the request. Select the complete subject and the kind of video wanted (tutorial, review, talk).",
	},

	// --- scholar ---
	{
		id: "arxiv",
		label: "arXiv",
		vertical: "scholar",
		kind: "paper",
		sxng: ["arxiv"],
		defaultOn: true,
		timeFilter: false,
		home: "https://arxiv.org",
		description: "Academic preprints on arXiv (physics, math, computer science)",
		ask: {
			question: "Is the user asking for academic papers, research or preprints?",
			yes: "The request mentions papers, research, arXiv, studies or preprints",
			no: "The request is not about academic research",
		},
		scopeNames: ["arXiv"],
		note: "Retrieve academic papers on the exact research topic. Select the complete technical topic, not question wording or already applied dates.",
	},
	{
		id: "papers",
		label: "Papers",
		vertical: "scholar",
		kind: "paper",
		sxng: ["crossref", "semantic scholar", "openalex", "europepmc"],
		defaultOn: true,
		timeFilter: false,
		home: "https://openalex.org",
		description: "Peer-reviewed papers across publishers (Crossref, Semantic Scholar, OpenAlex, Europe PMC)",
		ask: {
			question: "Is the user asking for academic papers, research or preprints?",
			yes: "The request mentions papers, research, studies, journals or citations",
			no: "The request is not about academic research",
		},
		scopeNames: ["Crossref", "Semantic Scholar", "OpenAlex"],
		note: "Retrieve academic papers on the exact research topic. Select the complete technical topic, not question wording or already applied dates.",
	},
	{
		id: "pubmed",
		label: "PubMed",
		vertical: "scholar",
		kind: "paper",
		sxng: ["pubmed"],
		defaultOn: false,
		timeFilter: false,
		home: "https://pubmed.ncbi.nlm.nih.gov",
		description: "Biomedical and life-science literature on PubMed",
		ask: {
			question: "Is the user asking for biomedical or life-science research?",
			yes: "The request is about medicine, biology, drugs, diseases or clinical research",
			no: "The request is not about biomedical research",
		},
		scopeNames: ["PubMed"],
		note: "Retrieve biomedical papers on the exact research topic.",
	},

	// --- code ---
	{
		id: "github",
		label: "GitHub",
		vertical: "code",
		kind: "code",
		sxng: ["github"],
		defaultOn: true,
		timeFilter: false,
		home: "https://github.com",
		description: "GitHub repositories and open source projects",
		ask: {
			question: "Is the user looking for code: repositories or open source projects?",
			yes: "The request names GitHub, or asks for repos, libraries, open source tools or projects",
			no: "The request is about discussion, news or opinions rather than code",
		},
		scopeNames: ["GitHub"],
		note: "Retrieve repositories or code examples for the GitHub-specific part of the request. When there are multiple platform clauses, select only the GitHub subject and its technical task. Preserve the complete software name and task-specific technologies.",
	},
	{
		id: "stackoverflow",
		label: "Stack Overflow",
		vertical: "code",
		kind: "discussion",
		sxng: ["stackoverflow"],
		defaultOn: true,
		timeFilter: false,
		home: "https://stackoverflow.com",
		description: "Programming questions and answers on Stack Overflow",
		ask: {
			question: "Would Stack Overflow answers fit this request?",
			yes: "The request names Stack Overflow, or asks how to fix, do or understand something in code: errors, APIs, configuration",
			no: "The request is not a programming question",
		},
		scopeNames: ["Stack Overflow", "StackOverflow", "stackexchange"],
		note: "Retrieve question threads. Select the error message, API or task and its technology, as a programmer would phrase it.",
	},
	{
		id: "mdn",
		label: "MDN",
		vertical: "code",
		kind: "reference",
		sxng: ["mdn"],
		defaultOn: true,
		timeFilter: false,
		home: "https://developer.mozilla.org",
		description: "Web platform documentation on MDN (HTML, CSS, JavaScript, HTTP)",
		ask: {
			question: "Would web-platform documentation (HTML, CSS, JavaScript, Web APIs) fit this request?",
			yes: "The request is about a web technology: an HTML element, CSS property, JavaScript API, DOM or HTTP",
			no: "The request is about another technology or not about code",
		},
		scopeNames: ["MDN", "Mozilla Developer Network"],
		note: "Retrieve web documentation. Select the element, property or API name with the technology it belongs to.",
	},
	{
		id: "npm",
		label: "npm",
		vertical: "code",
		kind: "code",
		direct: "npm",
		defaultOn: true,
		timeFilter: false,
		home: "https://www.npmjs.com",
		description: "JavaScript and Node.js packages on npm",
		ask: {
			question: "Is the user looking for a JavaScript or Node.js package?",
			yes: "The request names npm or a JavaScript library, or asks for a JS/TS package to use",
			no: "The request is not about JavaScript packages",
		},
		scopeNames: ["npm", "npmjs"],
		note: "Retrieve npm packages. Select what the package does or its name, as keywords.",
	},
	{
		id: "crates",
		label: "crates.io",
		vertical: "code",
		kind: "code",
		sxng: ["crates.io"],
		defaultOn: true,
		timeFilter: false,
		home: "https://crates.io",
		description: "Rust libraries on crates.io",
		ask: {
			question: "Is the user looking for a Rust crate?",
			yes: "The request names crates.io, cargo or a Rust library",
			no: "The request is not about Rust packages",
		},
		scopeNames: ["crates.io", "crates", "cargo"],
		note: "Retrieve Rust crates. Select what the crate does or its name, as keywords.",
	},
];

export const SOURCE_IDS = SOURCES.map((s) => s.id) as readonly SourceId[];

/** What the "all" tab searches when the judge singles out no source: the open web. */
export const DEFAULT_SOURCE_IDS: readonly SourceId[] = ["yahoo", "duckduckgo", "brave"];

export const TAB_IDS: readonly TabId[] = ["web", "news", "images", "videos", "scholar", "code"];

export function isSourceId(value: string | undefined | null): value is SourceId {
	return typeof value === "string" && (SOURCE_IDS as readonly string[]).includes(value);
}

export function isTabId(value: string | undefined | null): value is TabId {
	return typeof value === "string" && (TAB_IDS as readonly string[]).includes(value);
}

export function sourceById(id: SourceId): Source {
	const found = SOURCES.find((s) => s.id === id);
	if (!found) throw new Error(`Unknown source: ${id}`);
	return found;
}

export function sourcesOf(tab: TabId): Source[] {
	return SOURCES.filter((s) => s.vertical === tab);
}

/** Whether a deployment can query a source: most direct engines answer the Worker itself, the rest need the VPS backend. */
export function sourceAvailable(source: Source, hasBackend: boolean): boolean {
	if (!source.direct) return hasBackend;
	return GATEWAY_ENGINES.includes(source.direct) ? hasBackend : true;
}

// ---------------------------------------------------------------------------
// Time windows
// ---------------------------------------------------------------------------

export type WindowId = "any" | "day" | "week" | "month" | "year";

export interface Window {
	id: WindowId;
	label: string;
	/** How far back results may reach; Infinity for no limit. */
	hours: number;
	/** Value sent to engines that filter by date; undefined sends no filter. */
	timeRange?: TimeRange;
	description: string;
}

export const WINDOWS: readonly Window[] = [
	{ id: "any", label: "Any time", hours: Number.POSITIVE_INFINITY, description: "The request does not ask for recent results; older, evergreen pages are fine" },
	{ id: "day", label: "Past 24 hours", hours: 24, timeRange: "day", description: "Only things from today or the last day" },
	{ id: "week", label: "Past week", hours: 24 * 7, timeRange: "week", description: "Things from the last several days, up to a week" },
	{ id: "month", label: "Past month", hours: 24 * 30, timeRange: "month", description: "Things from the last few weeks, up to a month" },
	{ id: "year", label: "Past year", hours: 24 * 365, timeRange: "year", description: "Things from the last twelve months" },
];

export const DEFAULT_WINDOW: WindowId = "any";

export function isWindowId(value: string | undefined | null): value is WindowId {
	return typeof value === "string" && WINDOWS.some((w) => w.id === value);
}

export function windowById(id: WindowId): Window {
	const found = WINDOWS.find((w) => w.id === id);
	if (!found) throw new Error(`Unknown window: ${id}`);
	return found;
}
