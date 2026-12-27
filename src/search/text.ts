/** Small text helpers shared by the engines. */

const ENTITIES: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
	middot: "·",
	hellip: "…",
	ndash: "–",
	mdash: "—",
	lsquo: "‘",
	rsquo: "’",
	ldquo: "“",
	rdquo: "”",
	laquo: "«",
	raquo: "»",
};

/** Decodes the HTML and XML entities engines leave in titles and snippets. */
export function decodeEntities(text: string): string {
	if (!text.includes("&")) return text;
	// Decode once, so an escaped ampersand cannot start a second entity.
	return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (match, hex, decimal, name) => {
		if (hex) return safeCodePoint(Number.parseInt(hex, 16));
		if (decimal) return safeCodePoint(Number(decimal));
		const value = ENTITIES[name.toLowerCase()];
		return typeof value === "string" ? value : match;
	});
}

function safeCodePoint(value: number): string {
	return value >= 0 && value <= 0x10ffff && (value < 0xd800 || value > 0xdfff) ? String.fromCodePoint(value) : "";
}

/** Tags that only style the text they wrap; removing them must not break a sentence. */
const INLINE_TAGS =
	/^(?:a|abbr|b|bdi|bdo|cite|code|data|em|font|i|kbd|mark|picture|q|rp|rt|ruby|s|samp|small|source|span|strong|sub|sup|time|u|var|wbr)$/i;

/** Removes markup and leaves readable plain text: inline tags vanish, block tags become a space. */
export function stripTags(html: string): string {
	const text = html
		.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
		.replace(/<\/?([a-z][a-z0-9-]*)\b[^>]*>/gi, (tag, name: string) => (INLINE_TAGS.test(name) ? "" : " "));
	return normalizeWhitespace(decodeEntities(text));
}

export function normalizeWhitespace(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

/** Truncates on a word boundary and marks the cut with an ellipsis. */
export function truncate(text: string, max: number): string {
	if (text.length <= max) return text;
	const cut = text.slice(0, Math.max(0, max));
	const at = cut.lastIndexOf(" ");
	if (at > max * 0.6) return `${cut.slice(0, at)}…`;
	// A UTF-16 limit can bisect a supplementary character.
	return `${cut.replace(/[\ud800-\udbff]$/, "")}…`;
}

export function hostOf(url: string | URL): string {
	try {
		const parsed = typeof url === "string" ? new URL(url) : url;
		return parsed.hostname.toLowerCase().replace(/^www\./, "");
	} catch {
		return "";
	}
}

/** Drops tracking parameters; used for display URLs and for matching duplicates. */
export function tidyUrl(url: string): string {
	return parseTidyUrl(url)?.href ?? url;
}

/** Return the cleaned URL directly for callers that also need its parts. */
export function parseTidyUrl(url: string): URL | undefined {
	try {
		const parsed = new URL(url);
		parsed.hash = "";
		if (!parsed.search) return parsed;
		const keep = [...parsed.searchParams.entries()].filter(([key]) => !/^(utm_|ref$|ref_|fbclid|gclid|igshid|share_id|rdt|si$|feature$)/i.test(key));
		if (keep.length !== parsed.searchParams.size) {
			parsed.search = keep.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
		}
		return parsed;
	} catch {
		return undefined;
	}
}

/**
 * Normalizes the date shapes engines produce to ISO 8601 in UTC: a full
 * timestamp, or a calendar date when that is all the engine knew. A time
 * without a zone is read as UTC, so the answer does not depend on the
 * machine's clock setting. Returns null for anything that is not a date.
 */
export function normalizeDate(value: unknown): string | null {
	if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString().replace(".000Z", "Z") : null;
	if (typeof value !== "string" && typeof value !== "number") return null;
	let text = String(value).trim();
	if (!text) return null;

	// "2024-01-01 00:00:00" and friends.
	text = text.replace(/^(\d{4}-\d{2}-\d{2})[ t](\d{2}:\d{2}(?::\d{2})?(\.\d+)?)$/i, "$1T$2Z");
	// Date.parse silently rolls e.g. February 30 into March. Check the
	// original day before any timezone conversion and keep date precision.
	const date = /^(\d{4}-\d{2}-\d{2})(?=[T ]|$)/i.exec(text)?.[1];
	if (date) {
		const day = Number(date.slice(8));
		if ((text === date || day > 28) && new Date(`${date}T00:00:00Z`).getUTCDate() !== day) return null;
		if (text === date) return date;
	}
	// A timestamp at exactly midnight is a date the engine padded with zeros.
	const padded = /^(\d{4}-\d{2}-\d{2})T00:00:00(?:\.0+)?(?:Z|[+-]00:?00)?$/.test(text);
	const time = Date.parse(text);
	if (Number.isNaN(time)) return null;
	if (padded) return text.slice(0, 10);
	return new Date(time).toISOString().replace(".000Z", "Z");
}

const RELATIVE_AGE = /\b(\d+)\s*(minute|hour|day|week|month|year)s?\s*ago\b/i;
const US_DATE = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/;
const NAMED_DATE = /\b([A-Z][a-z]{2})\.? (\d{1,2}), (\d{4})\b|\b(\d{1,2}) ([A-Z][a-z]{2})\.? (\d{4})\b/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * The looser dates engines write into prose: "3 hours ago", "12/19/2026",
 * "May 21, 2024". Returns ISO 8601 in UTC, or null when there is no date.
 */
export function parseLooseDate(text: string | null | undefined, now = Date.now()): string | null {
	if (!text) return null;
	const relative = RELATIVE_AGE.exec(text);
	if (relative) {
		const amount = Number(relative[1]);
		const unit = relative[2]!.toLowerCase();
		const hours = { minute: 1 / 60, hour: 1, day: 24, week: 168, month: 720, year: 8760 }[unit];
		if (hours !== undefined) return normalizeDate(new Date(now - amount * hours * 3_600_000));
	}
	const us = US_DATE.exec(text);
	if (us) return normalizeDate(`${us[3]}-${us[1]!.padStart(2, "0")}-${us[2]!.padStart(2, "0")}`);
	const named = NAMED_DATE.exec(text);
	if (named) {
		// Built as a calendar date in UTC, so the day does not shift with the machine's zone.
		const month = MONTHS.indexOf((named[1] ?? named[5] ?? "").slice(0, 3));
		const year = Number(named[3] ?? named[6]);
		const day = Number(named[2] ?? named[4]);
		if (month !== -1 && day >= 1 && day <= 31) return normalizeDate(`${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
	}
	return null;
}

/** "1:05:08" or 3908 → seconds. */
export function parseDuration(value: unknown): number | null {
	if (typeof value === "number" && Number.isFinite(value) && value >= 0) return Math.round(value);
	if (typeof value !== "string") return null;
	const text = value.trim();
	if (!/^\d+(?::[0-5]?\d){0,2}$/.test(text)) return null;
	const seconds = text.split(":").reduce((total, part) => total * 60 + Number(part), 0);
	return Number.isSafeInteger(seconds) ? seconds : null;
}

/** "1600×914" → [width, height]. */
export function parseResolution(value: unknown): { width: number; height: number } | null {
	if (typeof value !== "string") return null;
	const match = /^\s*(\d{2,6})\s*[x×]\s*(\d{2,6})\s*$/i.exec(value);
	return match ? { width: Number(match[1]), height: Number(match[2]) } : null;
}

export function firstString(...values: unknown[]): string | null {
	for (const value of values) {
		if (typeof value === "string" && value.trim()) return value.trim();
		if (Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === "string")) {
			return value.join(", ");
		}
	}
	return null;
}
