import type { RawResult } from "./types.ts";

export interface DateRange {
	from?: string;
	to?: string;
}

export function isCalendarDate(value: unknown): value is string {
	if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const time = Date.parse(value);
	return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export interface SearchConstraints {
	terms: string;
	phrases: string[];
	excluded: string[];
	sites: string[];
	fileTypes: string[];
}

function siteHost(value: string): string | undefined {
	if (!/^[\p{L}\p{N}.-]+$/u.test(value) || !value.includes(".") || value.startsWith(".")) return;
	try {
		return new URL(`https://${value}`).hostname.replace(/\.$/, "");
	} catch {
		return undefined;
	}
}

export function searchConstraints(query: string): SearchConstraints {
	const phrases: string[] = [];
	const excluded: string[] = [];
	const sites: string[] = [];
	const fileTypes: string[] = [];
	const words: string[] = [];
	for (const token of query.match(/-?"[^"\r\n]+"|\S+/g) ?? []) {
		const host = /^site:/i.test(token) ? siteHost(token.slice(5)) : undefined;
		const fileType = /^filetype:([a-z0-9]{1,12})$/i.exec(token)?.[1];
		if (host) sites.push(host);
		else if (fileType) fileTypes.push(fileType.toLowerCase());
		else if (token.startsWith('"') && token.endsWith('"') && token.length > 2) {
			const phrase = token.slice(1, -1).trim();
			if (phrase) {
				phrases.push(phrase);
				words.push(phrase);
			}
		} else if (/^-(?:"[^"]+"|[\p{L}\p{N}][\p{L}\p{N}_'-]*)$/u.test(token)) {
			const word = token.slice(1).replace(/^"|"$/g, "").trim();
			if (word) excluded.push(word);
		} else words.push(token);
	}
	const terms = phrases.length || excluded.length || sites.length || fileTypes.length
		? words.join(" ") || sites.join(" ") || query
		: query;
	return { terms, phrases, excluded, sites, fileTypes };
}

export function hasOperators({ phrases, excluded, sites, fileTypes }: SearchConstraints): boolean {
	return Boolean(phrases.length || excluded.length || sites.length || fileTypes.length);
}

function normalize(value: string): string {
	return value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

export function resultFilter(operators: SearchConstraints, { from, to }: DateRange): (row: RawResult) => boolean {
	const phrases = operators.phrases.map(normalize);
	const excluded = operators.excluded.map((value) => {
		const word = normalize(value);
		return /^[a-z0-9]+$/.test(word) ? new RegExp(`\\b${word}\\b`) : word;
	});
	return (row) => {
		if (from || to) {
			const date = row.publishedAt?.slice(0, 10);
			if (!isCalendarDate(date) || (from && date < from) || (to && date > to)) return false;
		}
		if (operators.sites.length || operators.fileTypes.length) {
			let url: URL;
			try { url = new URL(row.url); } catch { return false; }
			const host = url.hostname.replace(/\.$/, "");
			if (operators.sites.length && !operators.sites.some((site) => host === site || host.endsWith(`.${site}`))) return false;
			if (operators.fileTypes.length && !operators.fileTypes.some((ext) => url.pathname.toLowerCase().endsWith(`.${ext}`))) return false;
		}
		if (phrases.length || excluded.length) {
			const fields = [normalize(row.title), normalize(row.snippet)];
			if (!phrases.every((phrase) => fields.some((field) => field.includes(phrase)))) return false;
			if (excluded.some((word) => fields.some((field) => typeof word === "string" ? field.includes(word) : word.test(field)))) return false;
		}
		return true;
	};
}
