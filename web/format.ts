/** How results are written out: addresses, ages, counts, lengths. */
import type { RankedItem } from "../src/search/rank.ts";
import { sourceById, type SourceId } from "../src/search/sources.ts";
import { hostOf, tidyUrl } from "../src/search/text.ts";
import { translate, type Lang } from "./i18n.ts";

/** `example.com › docs › guide`: the host, then the path's folders, as search engines show an address. */
export function crumbs(url: string, maxParts = 2): string {
	try {
		const parsed = new URL(tidyUrl(url));
		const parts = parsed.pathname
			.split("/")
			.filter((part) => part !== "")
			.slice(0, maxParts)
			.map((part) => decodeURIComponent(part));
		return [hostOf(parsed.href), ...parts].join(" › ");
	} catch {
		return url;
	}
}

function day(date: string, lang: Lang): string {
	return new Date(`${date}T00:00:00Z`).toLocaleDateString(lang === "zh-CN" ? "zh-CN" : "en-US", {
		year: "numeric",
		month: "short",
		day: "numeric",
		timeZone: "UTC",
	});
}

/** "just now", "3 hours ago", or the calendar date once it is older than a week. */
export function formatAge(item: Pick<RankedItem, "ageHours" | "publishedDate">, lang: Lang): string | null {
	const t = (key: Parameters<typeof translate>[1], n?: number) => translate(lang, key, n === undefined ? {} : { n });
	const hours = item.ageHours;
	if (hours === null) return item.publishedDate ? day(item.publishedDate.slice(0, 10), lang) : null;
	if (hours < 1) return t("age.now");
	if (hours < 24) return t(hours < 2 ? "age.hour" : "age.hours", Math.round(hours));
	if (hours < 24 * 7) return t(hours < 48 ? "age.day" : "age.days", Math.round(hours / 24));
	return item.publishedDate ? day(item.publishedDate.slice(0, 10), lang) : null;
}

/** 1234 → "1.2K"; Chinese counts in 万 and 亿. */
export function compact(value: number, lang: Lang): string {
	const units = lang === "zh-CN" ? [[1e8, "亿"], [1e4, "万"]] : [[1e9, "B"], [1e6, "M"], [1e3, "K"]];
	for (const [size, suffix] of units as [number, string][]) {
		if (value >= size) return `${Number((value / size).toFixed(1))}${suffix}`;
	}
	return String(Math.round(value));
}

/** 3908 → "1:05:08". */
export function duration(seconds: number | null | undefined): string | null {
	if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return null;
	const total = Math.max(0, Math.round(seconds));
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	const secondsLeft = String(total % 60).padStart(2, "0");
	return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${secondsLeft}` : `${minutes}:${secondsLeft}`;
}

/** 1234 ms → "1.2"; 12500 ms → "13"; almost nothing still reads as a moment. */
export function seconds(milliseconds: number): string {
	const value = Math.max(0.1, milliseconds / 1000);
	return value < 3 ? value.toFixed(1).replace(/\.0$/, "") : Math.round(value).toString();
}

/** The first letter of a name, for when a site has no icon. */
export function initial(text: string): string {
	const first = [...text.trim()][0] ?? "?";
	return first.toUpperCase();
}

const SOURCE_NAMES_ZH: Partial<Record<SourceId, string>> = {
	bingnews: "Bing 资讯",
	ddgnews: "DuckDuckGo 资讯",
	bingimages: "Bing 图片",
	bingvideos: "Bing 视频",
	ddgvideos: "DuckDuckGo 视频",
	papers: "论文数据库",
	commons: "Wikimedia Commons",
	boardreader: "BoardReader 论坛",
};

/** A source's name as the reader's language writes it; brand names stay as they are. */
export function sourceLabel(id: SourceId, lang: Lang): string {
	const source = sourceById(id);
	return lang === "zh-CN" ? (SOURCE_NAMES_ZH[id] ?? source.label) : source.label;
}

/** Hosts mainland China cannot reach directly; the Worker fetches those on the viewer's behalf. */
const PROXIED_HOSTS = new Set(["upload.wikimedia.org", "thumb.wikimedia.org", "i.ytimg.com", "img.youtube.com"]);

export function imageUrl(src: string): string {
	try {
		return PROXIED_HOSTS.has(new URL(src).hostname) ? `/api/image?url=${encodeURIComponent(src)}` : src;
	} catch {
		return src;
	}
}
