/**
 * Site links: when one site fills several rows, its home page is shown once
 * with a few of that site's other pages folded under it, as search engines do.
 */
import { hostOf, parseTidyUrl } from "../../src/search/text.ts";
import type { RankedItem } from "../../src/search/rank.ts";

export interface Sitelink {
	title: string;
	url: string;
	snippet: string;
}

/** A site's home page, with some of its other pages listed under it. */
export interface SiteGroup {
	/** The site as a reader would name it: `un.org`. */
	site: string;
	lead: RankedItem;
	links: Sitelink[];
}

export interface Placed {
	/** Rows in display order, a group's lead among them and its links folded away. */
	rows: RankedItem[];
	/** By the lead's id. */
	groups: Map<string, SiteGroup>;
}

const MAX_LINKS = 4;
const MIN_LINKS = 2;

/** Hosts whose pages belong to different people: a profile, a video, a repository. */
const PLATFORMS = new Set([
	"github.com",
	"gitlab.com",
	"stackoverflow.com",
	"stackexchange.com",
	"npmjs.com",
	"crates.io",
	"pypi.org",
	"youtube.com",
	"youtu.be",
	"bilibili.com",
	"twitter.com",
	"x.com",
	"facebook.com",
	"instagram.com",
	"tiktok.com",
	"douyin.com",
	"linkedin.com",
	"pinterest.com",
	"tumblr.com",
	"reddit.com",
	"quora.com",
	"medium.com",
	"dev.to",
	"zhihu.com",
	"weibo.com",
	"douban.com",
	"xiaohongshu.com",
	"news.ycombinator.com",
	"archive.org",
	"openstreetmap.org",
	"imdb.com",
	"goodreads.com",
	"etsy.com",
	"ebay.com",
	"amazon.com",
	"taobao.com",
	"tmall.com",
	"jd.com",
	"booking.com",
	"airbnb.com",
	"tripadvisor.com",
	"spotify.com",
	"soundcloud.com",
]);

/** Labels that sit under a country's top-level domain, as in `co.uk` or `com.cn`. */
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "gov", "edu", "ac", "go", "or", "ne", "gr", "in", "biz", "info", "name", "pro", "sch", "mil", "metro"]);

/** Each tenant has its own site, including any subdomains below it. */
const HOSTING_SUFFIXES = new Set(["github.io", "gitlab.io", "pages.dev", "vercel.app", "netlify.app", "wordpress.com", "blogspot.com"]);

function isPlatform(host: string): boolean {
	for (;;) {
		if (PLATFORMS.has(host)) return true;
		const dot = host.indexOf(".");
		if (dot < 0) return false;
		host = host.slice(dot + 1);
	}
}

/** The name a site is known by: `un.org`, not `news.un.org`; `bbc.co.uk` stays whole. */
export function siteOf(url: string): string {
	return siteForHost(hostOf(url).replace(/\.$/, ""));
}

function siteForHost(host: string): string {
	if (/^[\d.]+$/.test(host)) return host;
	const parts = host.split(".");
	const suffix = parts.slice(-2).join(".");
	const country = parts.at(-1)!.length === 2 && SECOND_LEVEL.has(parts.at(-2)!);
	return parts.length > 2 && (country || HOSTING_SUFFIXES.has(suffix)) ? parts.slice(-3).join(".") : suffix;
}

function webUrl(url: string): URL | undefined {
	const parsed = parseTidyUrl(url);
	return parsed?.protocol === "https:" || parsed?.protocol === "http:" ? parsed : undefined;
}

/** True when an address is a site's front page, or one section's or language's: `/`, `/en/`, `/durable-objects/`. */
export function isHomePage(url: string): boolean {
	const parsed = webUrl(url);
	return !!parsed && homePath(parsed);
}

function homePath(parsed: URL): boolean {
	if (parsed.search) return false;
	try {
		const segments = parsed.pathname.split("/").filter((part) => part !== "");
		// Anything with an id, a date or a deeper folder is a page of its own.
		if (segments.length > 1) return false;
		return segments.every((segment) => /^(?:index\.html|[\p{L}_-]{1,24})$/u.test(decodeURIComponent(segment)));
	} catch {
		return false;
	}
}

const FILLER = /^(?:官网|官方网站|首页|主页|欢迎.*|home(?: page)?|official (?:site|website)|welcome.*|front page)$/i;

/** A page's own name once it sits under its site: "会员国 | 联合国" is "会员国". */
export function sitelinkTitle(title: string, site: string, leadTitle: string): string {
	const clean = title.trim();
	const cut = /\s*[-–—|_·:»]\s*(\S.{0,30})$/u.exec(clean);
	if (!cut || cut.index === 0) return clean;
	const tail = cut[1]!.trim();
	const label = site.split(".")[0]!.toLowerCase();
	// The site's name as the host spells it, as its home page's title does, or as the reader's words do.
	const home = leadTitle.toLowerCase();
	const names = home.split(/[^\p{L}\p{N}]+/u).filter((name) => name.length >= (/^\p{Script=Han}/u.test(name) ? 2 : 3));
	const needle = tail.toLowerCase();
	// A Chinese site's name is written without spaces, so it is looked for the other way round.
	const inChinese = /^\p{Script=Han}{2,8}$/u.test(tail) && home.includes(needle);
	const named = inChinese || (label.length >= 3 && needle.includes(label)) || names.some((name) => needle.includes(name));
	return FILLER.test(tail) || named ? clean.slice(0, cut.index).trim() : clean;
}

/**
 * Folds the first site that has a home page and enough other pages under
 * that home page. Only one: a second group would be a list of sites.
 */
export function groupSites(items: readonly RankedItem[]): Placed {
	if (items.length < MIN_LINKS + 1) return { rows: [...items], groups: new Map() };
	const bySite = new Map<string, { item: RankedItem; key: string }[]>();
	// Insertion order preserves the first home page's rank, even if a deep link ranked higher.
	const leads = new Map<string, RankedItem>();
	for (const item of items) {
		if (item.kind === "image" || item.kind === "video") continue;
		const url = webUrl(item.url);
		if (!url) continue;
		const host = hostOf(url).replace(/\.$/, "");
		if (isPlatform(host)) continue;
		const site = siteForHost(host);
		if (homePath(url)) {
			if (!leads.has(site)) leads.set(site, item);
			continue;
		}
		const pages = bySite.get(site) ?? [];
		// Tracking has already been removed. Query parameters can identify different pages.
		const key = url.host + url.pathname.replace(/\/+$/, "") + (url.search ? "?" + url.searchParams.toString() : "");
		pages.push({ item, key });
		bySite.set(site, pages);
	}

	for (const [site, lead] of leads) {
		const pages = bySite.get(site);
		if (!pages || pages.length < MIN_LINKS) continue;
		const folded = new Set<string>();
		const links: Sitelink[] = [];
		for (const { item, key } of pages) {
			if (item.id === lead.id || !item.title.trim() || folded.has(key)) continue;
			folded.add(key);
			links.push({ title: sitelinkTitle(item.title, site, lead.title), url: item.url, snippet: item.snippet });
			if (links.length >= MAX_LINKS) break;
		}
		if (links.length < MIN_LINKS) continue;
		const hidden = new Set<RankedItem>();
		for (const { item, key } of pages) if (folded.has(key)) hidden.add(item);
		return {
			rows: items.filter((item) => !hidden.has(item)),
			groups: new Map([[lead.id, { site, lead, links }]]),
		};
	}
	return { rows: [...items], groups: new Map() };
}
