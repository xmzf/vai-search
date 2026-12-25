/**
 * Site links: when one site fills several rows, its home page is shown once
 * with a few of that site's other pages folded under it, as search engines do.
 */
import { hostOf, tidyUrl } from "../../src/search/text.ts";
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
/** Fewer pages than this from one site are just results. */
const MIN_PAGES = 3;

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

/** The name a site is known by: `un.org`, not `news.un.org`; `bbc.co.uk` stays whole. */
export function siteOf(url: string): string {
	const parts = hostOf(url).split(".");
	if (parts.length > 2 && parts.at(-1)!.length === 2 && SECOND_LEVEL.has(parts.at(-2)!)) return parts.slice(-3).join(".");
	return parts.slice(-2).join(".");
}

/** True when an address is a site's front page, or one section's or language's: `/`, `/en/`, `/durable-objects/`. */
export function isHomePage(url: string): boolean {
	try {
		const parsed = new URL(tidyUrl(url));
		const segments = parsed.pathname.split("/").filter((part) => part !== "");
		// Anything with an id, a date or a deeper folder is a page of its own.
		if (segments.length > 1 || parsed.search) return false;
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
	const bySite = new Map<string, RankedItem[]>();
	for (const item of items) {
		if (item.kind === "image" || item.kind === "video" || PLATFORMS.has(hostOf(item.url))) continue;
		const site = siteOf(item.url);
		const pages = bySite.get(site) ?? [];
		pages.push(item);
		bySite.set(site, pages);
	}

	for (const lead of items) {
		const pages = bySite.get(siteOf(lead.url));
		if (!pages || pages.length < MIN_PAGES || !isHomePage(lead.url)) continue;
		const seen = new Set<string>();
		const links: Sitelink[] = [];
		for (const page of pages) {
			const path = canonical(page.url);
			// The same page under another address, and the home page itself, are not links.
			if (page.id === lead.id || !page.title || seen.has(path) || isHomePage(page.url)) continue;
			seen.add(path);
			links.push({ title: sitelinkTitle(page.title, siteOf(lead.url), lead.title), url: page.url, snippet: page.snippet });
			if (links.length >= MAX_LINKS) break;
		}
		// A home page with a single other page is not a group.
		if (links.length < 2) continue;
		const folded = new Set(links.map((link) => canonical(link.url)));
		return {
			rows: items.filter((item) => item.id === lead.id || !folded.has(canonical(item.url))),
			groups: new Map([[lead.id, { site: siteOf(lead.url), lead, links }]]),
		};
	}
	return { rows: [...items], groups: new Map() };
}

/** Host and path, the part that tells pages of one site apart. */
function canonical(url: string): string {
	try {
		const parsed = new URL(tidyUrl(url));
		return parsed.host.toLowerCase() + parsed.pathname.replace(/\/+$/, "");
	} catch {
		return url;
	}
}
