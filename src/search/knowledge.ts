/**
 * The knowledge card: what the free Wikipedia and Wikidata APIs know about
 * the article a search led with. The Worker asks both itself, so the reader
 * needs no access to either site, and every picture is served by the image
 * route. Nothing here is required: a part that fails or runs out of time is
 * simply left out, and the card keeps what it already had.
 */
import { once, type LaneCache } from "./cache.ts";
import { fetchJson, type FetchOptions } from "./fetch.ts";
import { toSimplified, simplifiedChinese } from "./script.ts";
import type { Infobox, InfoboxImage, InfoboxRelated } from "./searxng.ts";
import { hostOf, normalizeWhitespace } from "./text.ts";

/** Pictures on a card: the lead one, then others from the article. */
const MAX_IMAGES = 6;
const MAX_FACTS = 8;
const MAX_RELATED = 6;
/** A property with more statements than this lists things (every member of a body): it makes no "people also search for" cards. */
const LIST_LIKE = 12;
/** The whole lookup shares one deadline, so a slow answer delays nothing else. */
const BUDGET_MS = 5_000;
const STEP_MS = 4_000;
const TTL_SECONDS = 7 * 24 * 3600;

/** Human (Q5) and disambiguation pages make neither facts nor "also searched for" cards. */
const SKIPPED_ITEMS = new Set(["Q5", "Q4167410"]);
const PICTURE_FILE = /\.(jpe?g|png|webp)$/i;
const PICTURE_MIME = /^image\/(jpeg|png|webp)$/;
const ITEM_ID = /(Q\d+)$/;
const CJK = /[\u3400-\u9fff]/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Units worth a suffix, as Wikidata names them. */
const UNITS: Record<string, [string, string]> = {
	Q712226: ["平方公里", "km²"],
	Q253276: ["平方米", "m²"],
	Q828224: ["公里", "km"],
	Q11573: ["米", "m"],
	Q174728: ["厘米", "cm"],
	Q23423: ["千克", "kg"],
};

export interface KnowledgeLocale {
	/** Wikipedia language code, e.g. `zh` or `en`. */
	wiki: string;
	/** Wikidata language codes, best first. */
	labels: string[];
	/** How dates and numbers are written. */
	style: "zh" | "en";
	/** A Wikipedia text variant to ask for, such as `zh-cn` for simplified characters. */
	variant?: string;
}

/** How to ask and how to write, for the language the search was made in. */
export function knowledgeLocale(language: string): KnowledgeLocale {
	const tag = language === "auto" ? "en" : language;
	const wiki = tag.slice(0, 2).toLowerCase();
	const chinese = wiki === "zh";
	const traditional = chinese && !simplifiedChinese(tag);
	return {
		wiki,
		labels: chinese ? (traditional ? ["zh-hant", "zh-tw", "zh-hk", "zh", "en"] : ["zh-cn", "zh-hans", "zh", "zh-hant", "en"]) : [tag.toLowerCase(), wiki, "en"],
		style: chinese ? "zh" : "en",
		...(chinese && !traditional ? { variant: "zh-cn" } : {}),
	};
}

// ---------------------------------------------------------------------------
// API shapes
// ---------------------------------------------------------------------------

interface WikiPicture {
	source?: string;
	width?: number;
	height?: number;
}

interface WikiPage {
	title?: string;
	missing?: boolean;
	extract?: string;
	description?: string;
	pageprops?: { wikibase_item?: string };
	thumbnail?: WikiPicture;
	imageinfo?: { thumburl?: string; thumbwidth?: number; thumbheight?: number; width?: number; height?: number; mime?: string }[];
}

interface WikiQuery {
	query?: { pages?: WikiPage[] };
	parse?: { images?: string[] };
}

interface WbValue {
	id?: string;
	time?: string;
	precision?: number;
	amount?: string;
	unit?: string;
}

interface WbClaim {
	rank?: "preferred" | "normal" | "deprecated";
	mainsnak?: { datavalue?: { value?: unknown } };
	qualifiers?: Record<string, { datavalue?: { value?: unknown } }[]>;
}

interface WbNames {
	value?: string;
}

interface WbEntity {
	labels?: Record<string, WbNames>;
	descriptions?: Record<string, WbNames>;
	sitelinks?: Record<string, { title?: string }>;
	claims?: Record<string, WbClaim[]>;
}

interface WbEntities {
	entities?: Record<string, WbEntity | null>;
}

// ---------------------------------------------------------------------------
// Facts
// ---------------------------------------------------------------------------

/** One thing a fact names, and where it leads. */
interface FactLine {
	id?: string;
	text: string;
	url?: string;
}

interface FactPart {
	property: string;
	kind: "time" | "item" | "quantity" | "url";
	limit?: number;
	/**
	 * How several statements are ordered. `held`: what is still held first, then
	 * what lasted longest. `current`: only that, and what came before only when
	 * that was one thing. `described`: what the subject's description calls it
	 * first. Without an order they come as recorded.
	 */
	order?: "held" | "current" | "described";
	/** Statements naming what this other property names too are left out: a position that is also an occupation is the occupation. */
	except?: string;
}

interface FactSpec {
	/** Chinese and English names, in that order; or the names once the subject and its things are known. */
	label: [string, string] | ((entity: WbEntity, names: Map<string, WbEntity>, locale: KnowledgeLocale) => [string, string]);
	/** What fills the line, in order: a date, then the place it happened. */
	parts: FactPart[];
}

const hasAny = (entity: WbEntity, ...properties: string[]) => properties.some((property) => (entity.claims?.[property]?.length ?? 0) > 0);

/** In the order a card shows them: who someone is before what they wrote. */
const FACTS: FactSpec[] = [
	{ label: ["出生", "Born"], parts: [{ property: "P569", kind: "time" }, { property: "P19", kind: "item" }] },
	{ label: ["逝世", "Died"], parts: [{ property: "P570", kind: "time" }, { property: "P20", kind: "item" }] },
	{ label: ["国籍", "Nationality"], parts: [{ property: "P27", kind: "item", limit: 3, order: "current" }] },
	{ label: ["职业", "Occupation"], parts: [{ property: "P106", kind: "item", limit: 3, order: "described" }] },
	{ label: ["职位", "Position"], parts: [{ property: "P39", kind: "item", limit: 2, order: "held", except: "P106" }] },
	{ label: ["政党", "Political party"], parts: [{ property: "P102", kind: "item", limit: 2 }] },
	{ label: ["代表作", "Notable work"], parts: [{ property: "P800", kind: "item", limit: 3 }] },
	{ label: ["配偶", "Spouse"], parts: [{ property: "P26", kind: "item", limit: 4 }] },
	{ label: ["子女", "Children"], parts: [{ property: "P40", kind: "item", limit: 6 }] },
	{ label: ["毕业院校", "Education"], parts: [{ property: "P69", kind: "item", limit: 2 }] },
	{ label: ["创立", "Founded"], parts: [{ property: "P571", kind: "time" }] },
	{ label: ["创始人", "Founder"], parts: [{ property: "P112", kind: "item", limit: 4 }] },
	{ label: ["总部", "Headquarters"], parts: [{ property: "P159", kind: "item", limit: 2 }] },
	{ label: ["员工数", "Employees"], parts: [{ property: "P1128", kind: "quantity" }] },
	{ label: ["所在地", "Location"], parts: [{ property: "P276", kind: "item", limit: 2 }, { property: "P131", kind: "item", limit: 2 }] },
	{ label: ["国家", "Country"], parts: [{ property: "P17", kind: "item", limit: 2 }] },
	{ label: ["人口", "Population"], parts: [{ property: "P1082", kind: "quantity" }] },
	{ label: ["面积", "Area"], parts: [{ property: "P2046", kind: "quantity" }] },
	// A country has a capital; a province or a city has a seat of government, and a city's is a district of its own.
	{
		label: (entity, names, locale) => {
			if (!hasAny(entity, "P17", "P131")) return ["首都", "Capital"];
			const seat = firstName(names.get(valueOf(current(entity.claims?.P36)[0])?.id ?? "")?.labels, locale.labels) ?? "";
			return /(^|[^特])区$|district\b/i.test(seat) ? ["行政中心", "Administrative seat"] : ["首府", "Capital"];
		},
		parts: [{ property: "P36", kind: "item", limit: 2 }],
	},
	{ label: ["官方语言", "Official language"], parts: [{ property: "P37", kind: "item", limit: 6 }] },
	{ label: ["货币", "Currency"], parts: [{ property: "P38", kind: "item", limit: 2 }] },
	{ label: ["作者", "Author"], parts: [{ property: "P50", kind: "item", limit: 3 }] },
	{ label: ["导演", "Director"], parts: [{ property: "P57", kind: "item", limit: 2 }] },
	{ label: ["发行", "Released"], parts: [{ property: "P577", kind: "time" }] },
	{ label: ["主演", "Starring"], parts: [{ property: "P161", kind: "item", limit: 4 }] },
	{ label: ["平台", "Platform"], parts: [{ property: "P400", kind: "item", limit: 4 }] },
	{ label: ["开发者", "Developer"], parts: [{ property: "P178", kind: "item", limit: 2 }] },
	// A link says less about a thing than anything else here, so it comes last.
	{ label: ["官方网站", "Official website"], parts: [{ property: "P856", kind: "url" }] },
];

/** Family and the people and things around a subject, closest first. */
const RELATED = [
	"P26", // spouse
	"P40", // child
	"P22", // father
	"P25", // mother
	"P3373", // sibling
	"P800", // notable work
	"P61", // discoverer or inventor
	"P112", // founded by
	"P127", // owned by
	"P749", // parent organisation
	"P178", // developer
	"P176", // manufacturer
	"P50", // author
	"P57", // director
	"P175", // performer
	"P161", // cast member
	"P361", // part of
	"P527", // has part
	"P463", // member of
	"P17", // country
	"P131", // located in
	"P159", // headquarters location
	"P36", // capital
	"P276", // location
];

function valueOf(claim: WbClaim | undefined): WbValue | undefined {
	const value = claim?.mainsnak?.datavalue?.value;
	return typeof value === "object" && value !== null ? (value as WbValue) : undefined;
}

/** The statements that count: never deprecated ones, and only the preferred ones when there are any. */
function current(claims: WbClaim[] | undefined): WbClaim[] {
	const live = (claims ?? []).filter((claim) => claim.rank !== "deprecated");
	const preferred = live.filter((claim) => claim.rank === "preferred");
	return preferred.length > 0 ? preferred : live;
}

/** A Wikidata time as days, so that two can be compared; a year or a month counts from its first day. */
function days(time: unknown): number | undefined {
	const match = typeof time === "string" ? /^([+-])(\d+)-(\d{2})-(\d{2})/.exec(time) : null;
	if (!match) return undefined;
	const date = new Date(0);
	date.setUTCHours(0, 0, 0, 0);
	date.setUTCFullYear(Number(match[2]) * (match[1] === "-" ? -1 : 1), Math.max(1, Number(match[3])) - 1, Math.max(1, Number(match[4])));
	return date.getTime() / 86_400_000;
}

/** When a statement starts and ends, from its qualifiers. */
function spanOf(claim: WbClaim): { start?: number; end?: number } {
	// A time that is not known to at least the year is not a time.
	const at = (property: string) => {
		const value = claim.qualifiers?.[property]?.[0]?.datavalue?.value;
		const time = typeof value === "object" && value !== null ? (value as WbValue) : undefined;
		return time && time.precision !== undefined && time.precision >= 7 ? days(time.time) : undefined;
	};
	return { start: at("P580"), end: at("P582") };
}

/** When the subject was born and died. */
function lifeOf(entity: WbEntity): { start?: number; end?: number } {
	const at = (property: string) => days(valueOf(current(entity.claims?.[property])[0])?.time);
	return { start: at("P569"), end: at("P570") };
}

/** Whether a statement still holds: nothing ends it, or what ends it is the end of the subject's life. */
function isHeld(claim: WbClaim, life: { end?: number }): boolean {
	const end = spanOf(claim).end;
	return end === undefined || (life.end !== undefined && end >= life.end - 365);
}

/** The statements of a property in the order a card shows them. */
function statements(entity: WbEntity, part: FactPart): WbClaim[] {
	const claims = current(entity.claims?.[part.property]);
	if (part.order !== "held" && part.order !== "current") return claims;
	const life = lifeOf(entity);
	const recorded = new Map(claims.map((claim, index) => [claim, index]));
	const start = (claim: WbClaim) => spanOf(claim).start ?? -Infinity;
	// What is still held lasts until today.
	const length = (claim: WbClaim) => {
		const { start: from, end } = spanOf(claim);
		const began = from ?? life.start;
		if (began === undefined) return 0;
		return Math.max(0, (end ?? life.end ?? Date.now() / 86_400_000) - began);
	};
	const held = claims.filter((claim) => isHeld(claim, life)).sort((a, b) => start(a) - start(b) || recorded.get(a)! - recorded.get(b)!);
	const before = claims.filter((claim) => !isHeld(claim, life)).sort((a, b) => length(b) - length(a) || recorded.get(a)! - recorded.get(b)!);
	// Citizenship held for a few years each is history: what is held names itself, and what came before only when that was one thing.
	return part.order === "current" ? (held.length >= 2 ? held : held.concat(before.slice(0, 2 - held.length))) : held.concat(before);
}

/** The things a property points at, in the card's order, each once. */
function itemIds(entity: WbEntity, part: Pick<FactPart, "property" | "order" | "except">): string[] {
	const except = new Set((part.except ? current(entity.claims?.[part.except]) : []).flatMap((claim) => valueOf(claim)?.id ?? []));
	const out: string[] = [];
	for (const claim of statements(entity, { kind: "item", ...part })) {
		const id = valueOf(claim)?.id;
		if (id && !out.includes(id) && !except.has(id)) out.push(id);
	}
	return out;
}

/** The occupations as a reader would list them: what the description calls the subject first, a job left years ago last. */
function described(entity: WbEntity, property: string, ids: string[], names: Map<string, WbEntity>, locale: KnowledgeLocale): FactLine[] {
	const label = (id: string) => firstName(names.get(id)?.labels, locale.labels);
	const description = locale.labels.flatMap((language) => entity.descriptions?.[language]?.value?.toLowerCase() ?? []);
	const known = new Set(ids.flatMap((id) => label(id)?.toLowerCase() ?? []));
	/**
	 * Where a name stands in the descriptions, as [by, line, place]: a name found as it is
	 * comes before one that only ends in a name that is found ("理论物理学家" with
	 * "物理学家", "文学评论家" with "评论家"). A mere ending such as "学家" is not a name.
	 */
	const place = (name: string): number => {
		const find = (part: string) => {
			for (const [line, text] of description.entries()) {
				const at = text.indexOf(part);
				if (at >= 0) return line * 1e6 + at;
			}
			return undefined;
		};
		if (!name) return Number.MAX_SAFE_INTEGER;
		const exact = find(name);
		if (exact !== undefined) return exact;
		const words = name.split(" ");
		const endings = CJK.test(name) ? Array.from({ length: name.length - 2 }, (_, at) => name.slice(at + 1)) : words.slice(1).map((_, at) => words.slice(at + 1).join(" "));
		for (const part of endings) {
			if (part.length < 3 && !known.has(part)) continue;
			const found = find(part);
			if (found !== undefined) return 1e12 + found;
		}
		return 2e12;
	};
	const life = lifeOf(entity);
	// A job the subject left years ago is named after the ones kept.
	const gone = new Set(ids.filter((id) => current(entity.claims?.[property]).every((claim) => valueOf(claim)?.id !== id || !isHeld(claim, life))));
	const ranked = ids
		.map((id, index) => {
			const name = label(id)?.toLowerCase() ?? "";
			return { id, index, name, at: place(name) };
		})
		.sort((a, b) => a.at - b.at || Number(gone.has(a.id)) - Number(gone.has(b.id)) || a.index - b.index);
	const out: FactLine[] = [];
	for (const { id, name } of ranked) {
		// "物理学家、理论物理学家" says one thing twice.
		if (!name || out.some((shown) => shown.text.toLowerCase().includes(name) || name.includes(shown.text.toLowerCase()))) continue;
		out.push({ id, text: label(id)! });
	}
	return out;
}

function firstName(names: Record<string, WbNames> | undefined, languages: readonly string[]): string | undefined {
	for (const language of languages) {
		const value = names?.[language]?.value?.trim();
		if (value) return value;
	}
	return undefined;
}

function ordinal(number: number): string {
	const last = number % 100;
	return `${number}${last >= 11 && last <= 13 ? "th" : ["th", "st", "nd", "rd"][number % 10] ?? "th"}`;
}

/** A Wikidata time, written the way the reader's language writes dates. */
export function formatWikidataTime(time: string | undefined, precision: number | undefined, style: "zh" | "en"): string | null {
	const match = typeof time === "string" ? /^([+-])(\d+)-(\d{2})-(\d{2})/.exec(time) : null;
	if (!match || precision === undefined || precision < 7) return null;
	const before = match[1] === "-";
	const year = Number(match[2]);
	const month = Number(match[3]);
	const day = Number(match[4]);
	if (!Number.isFinite(year)) return null;
	const era = before ? (style === "zh" ? "前" : "") : "";
	const suffix = before ? (style === "zh" ? "" : " BC") : "";
	if (precision <= 7) {
		const century = Math.floor((year - 1) / 100) + 1;
		return style === "zh" ? `${era}${century}世纪` : `${ordinal(century)} century${suffix}`;
	}
	if (precision === 8) {
		const decade = Math.floor(year / 10) * 10;
		return style === "zh" ? `${era}${decade}年代` : `${era}${decade}s${suffix}`;
	}
	if (precision === 9) return style === "zh" ? `${era}${year}年` : `${era}${year}${suffix}`;
	if (precision === 10) return style === "zh" ? `${era}${year}年${month}月` : `${MONTHS[month - 1]} ${era}${year}${suffix}`;
	return style === "zh" ? `${era}${year}年${month}月${day}日` : `${MONTHS[month - 1]} ${day}, ${era}${year}${suffix}`;
}

/** A count as people say it: 14亿 and 1.4B rather than 1400000000; small ones keep every digit. */
export function formatQuantity(amount: string | undefined, unit: string | undefined, style: "zh" | "en"): string | null {
	if (typeof amount !== "string") return null;
	const value = Number.parseFloat(amount);
	if (!Number.isFinite(value)) return null;
	const absolute = Math.abs(value);
	// Above a cut a count is scaled: thousands stay in thousands until ten of them.
	const units: [number, string, number][] =
		style === "zh" ? [[1e12, "万亿", 1e12], [1e8, "亿", 1e8], [1e4, "万", 1e4]] : [[1e12, "T", 1e12], [1e9, "B", 1e9], [1e6, "M", 1e6], [1e4, "K", 1e3]];
	const scale = units.find(([cut]) => absolute >= cut);
	const text = scale
		? `${Number((value / scale[2]).toFixed(absolute >= scale[0] * 100 ? 0 : 1))}${scale[1]}`
		: style === "en"
			? value.toLocaleString("en-US", { maximumFractionDigits: 2 })
			: String(Number(value.toFixed(2)));
	const measure = unit ? UNITS[ITEM_ID.exec(unit)?.[1] ?? ""]?.[style === "zh" ? 0 : 1] : undefined;
	return measure ? (style === "zh" ? `${text}${measure}` : `${text} ${measure}`) : text;
}

function renderPart(entity: WbEntity, part: FactPart, names: Map<string, WbEntity>, locale: KnowledgeLocale): FactLine[] {
	if (part.kind === "item") {
		const ids = itemIds(entity, part);
		const lines =
			part.order === "described"
				? described(entity, part.property, ids, names, locale)
				: ids.flatMap((id) => {
						const label = firstName(names.get(id)?.labels, locale.labels);
						return label ? [{ id, text: label }] : [];
					});
		// A thing with no name in a language the reader reads is left out rather than shown as a number.
		return lines.slice(0, part.limit ?? 1);
	}
	const claim = current(entity.claims?.[part.property])[0];
	if (part.kind === "url") {
		// Shown as the site's name; the link is the whole address.
		const link = typeof claim?.mainsnak?.datavalue?.value === "string" ? (claim.mainsnak.datavalue.value as string) : "";
		return /^https?:\/\//i.test(link) ? [{ text: hostOf(link) ?? link, url: link }] : [];
	}
	const value = valueOf(claim);
	if (!value) return [];
	if (part.kind === "time") {
		const text = formatWikidataTime(value.time, value.precision, locale.style);
		return text ? [{ text }] : [];
	}
	const text = formatQuantity(value.amount, value.unit, locale.style);
	if (!text) return [];
	// A count is for a moment: "44,000 (2023)".
	const when = claim?.qualifiers?.P585?.[0]?.datavalue?.value;
	const point = typeof when === "object" && when ? formatWikidataTime((when as WbValue).time, (when as WbValue).precision, locale.style) : null;
	return [{ text: point ? (locale.style === "zh" ? `${text}（${point}）` : `${text} (${point})`) : text }];
}

/** The card's fact table, best first and at most `MAX_FACTS`, and every thing it names. */
function factTable(
	entity: WbEntity,
	names: Map<string, WbEntity>,
	locale: KnowledgeLocale,
): { facts: NonNullable<Infobox["attributes"]>; shown: Set<string> } {
	const facts: NonNullable<Infobox["attributes"]> = [];
	const shown = new Set<string>();
	const zh = locale.style === "zh";
	for (const spec of FACTS) {
		if (facts.length >= MAX_FACTS) break;
		const lines = spec.parts.map((part) => renderPart(entity, part, names, locale));
		if (lines.every((line) => line.length === 0)) continue;
		// A list reads "A、B"; a date and its place read "1887年10月31日，溪口镇". A part with nothing to say is left out.
		const value = lines
			.map((line) => line.map((item) => item.text).join(zh ? "、" : ", "))
			.filter(Boolean)
			.join(zh ? "，" : ", ");
		// Two lines saying the same thing ("所在地: 美国", "国家: 美国") say it once.
		if (value === "" || facts.some((fact) => fact.value === value)) continue;
		const url = lines.flat().find((item) => item.url)?.url;
		const label = typeof spec.label === "function" ? spec.label(entity, names, locale) : spec.label;
		for (const line of lines.flat()) if (line.id) shown.add(line.id);
		facts.push({ label: label[zh ? 0 : 1], value, ...(url ? { url } : {}) });
	}
	return { facts, shown };
}

/** The lines of the card's fact table, best first and at most `MAX_FACTS`. */
export function knowledgeFacts(entity: WbEntity, names: Map<string, WbEntity>, locale: KnowledgeLocale): NonNullable<Infobox["attributes"]> {
	return factTable(entity, names, locale).facts;
}

/** Things worth a card under "people also search for", skipping what the fact table already names when it can. */
export function relatedIds(entity: WbEntity, shown: ReadonlySet<string>): string[] {
	const fresh: string[] = [];
	const repeats: string[] = [];
	for (const property of RELATED) {
		if ((entity.claims?.[property]?.length ?? 0) > LIST_LIKE) continue;
		for (const id of itemIds(entity, { property })) {
			if (SKIPPED_ITEMS.has(id) || fresh.includes(id) || repeats.includes(id)) continue;
			(shown.has(id) ? repeats : fresh).push(id);
		}
	}
	return [...fresh, ...repeats].slice(0, MAX_RELATED + 4);
}

// ---------------------------------------------------------------------------
// Pictures
// ---------------------------------------------------------------------------

/** A picture address without its tracking, kept only when the image route can relay it. */
function picture(source: unknown, width: unknown, height: unknown, minWidth: number): InfoboxImage | undefined {
	if (typeof source !== "string" || !/^https:\/\/[a-z.]*wikimedia\.org\//i.test(source)) return undefined;
	const w = typeof width === "number" ? width : 0;
	const h = typeof height === "number" ? height : 0;
	if (w < minWidth || h < 1) return undefined;
	return { src: source.split(/[?#]/)[0]!, width: w, height: h };
}

/** The file a thumbnail shows, so the same picture is not placed twice. */
function fileOf(src: string): string {
	const parts = src.split(/[?#]/)[0]!.split("/");
	// In ".../thumb/a/ab/Name.jpg/480px-Name.jpg" the file is the segment before the rendered size.
	const name = parts.includes("thumb") ? parts[parts.length - 2] : parts[parts.length - 1];
	try {
		return decodeURIComponent(name ?? "").toLowerCase();
	} catch {
		return (name ?? "").toLowerCase();
	}
}

function wikiApi(locale: KnowledgeLocale, params: Record<string, string>): string {
	return `https://${locale.wiki}.wikipedia.org/w/api.php?${new URLSearchParams({
		format: "json",
		formatversion: "2",
		...(locale.variant ? { variant: locale.variant } : {}),
		...params,
	})}`;
}

function wikidataApi(params: Record<string, string>): string {
	return `https://www.wikidata.org/w/api.php?${new URLSearchParams({ format: "json", ...params })}`;
}

const step = (signal: AbortSignal): FetchOptions => ({ signal, timeoutMs: STEP_MS });

/** `undefined` instead of an error: one missing part must not cost the card the rest. */
function soft<T>(work: Promise<T>): Promise<T | undefined> {
	return work.then(
		(value) => value,
		() => undefined,
	);
}

/** The pictures among files, in the order asked for. Icons, flags and letterheads are vector art or small; a photo is none of those. */
function filePictures(files: string[], pages: WikiPage[] | undefined): InfoboxImage[] {
	const byTitle = new Map((pages ?? []).map((page) => [page.title, page]));
	const out: InfoboxImage[] = [];
	for (const name of files) {
		const info = byTitle.get(name)?.imageinfo?.[0];
		if (!info || !PICTURE_MIME.test(info.mime ?? "")) continue;
		const ratio = (info.width ?? 0) / Math.max(1, info.height ?? 1);
		if ((info.width ?? 0) < 400 || (info.height ?? 0) < 240 || ratio < 0.4 || ratio > 3.2) continue;
		const image = picture(info.thumburl, info.thumbwidth, info.thumbheight, 200);
		if (image) out.push(image);
	}
	return out;
}

async function filePicturesOf(locale: KnowledgeLocale, files: string[], signal: AbortSignal): Promise<InfoboxImage[]> {
	if (files.length === 0) return [];
	const body = await fetchJson<WikiQuery>(
		wikiApi(locale, { action: "query", titles: files.join("|"), prop: "imageinfo", iiprop: "url|size|mime", iiurlwidth: "480" }),
		step(signal),
	);
	return filePictures(files, body.query?.pages);
}

/** Pictures each once, by the file they show. */
function gallery(images: (InfoboxImage | undefined)[]): InfoboxImage[] {
	const seen = new Set<string>();
	const out: InfoboxImage[] = [];
	for (const image of images) {
		if (!image) continue;
		const file = fileOf(image.src);
		if (seen.has(file)) continue;
		seen.add(file);
		out.push(image);
	}
	return out.slice(0, MAX_IMAGES);
}

/** Whether the subject is a person: a person is shown in pictures of themselves, whatever else the article illustrates. */
function isPerson(entity: WbEntity): boolean {
	return current(entity.claims?.P31).some((claim) => valueOf(claim)?.id === "Q5");
}

/** The files Wikidata keeps as pictures of the subject, the preferred ones first. */
function depictionFiles(entity: WbEntity): string[] {
	return (entity.claims?.P18 ?? [])
		.filter((claim) => claim.rank !== "deprecated")
		.sort((a, b) => Number(b.rank === "preferred") - Number(a.rank === "preferred"))
		.flatMap((claim) => {
			const name = claim.mainsnak?.datavalue?.value;
			return typeof name === "string" && PICTURE_FILE.test(name) ? [`File:${name}`] : [];
		})
		.slice(0, MAX_IMAGES);
}

/** Other pictures from the article, in the order it shows them: the infobox portrait first, the rest below. */
async function articlePictures(locale: KnowledgeLocale, title: string, signal: AbortSignal): Promise<InfoboxImage[]> {
	// A parsed page names its pictures without the namespace they live in.
	const parsed = await fetchJson<WikiQuery>(wikiApi(locale, { action: "parse", page: title, redirects: "1", prop: "images" }), step(signal));
	const files = (parsed.parse?.images ?? [])
		.filter((name) => PICTURE_FILE.test(name))
		.slice(0, 36)
		.map((name) => `File:${name}`);
	// Twelve long names at a time keeps each request address short; the batches are asked together.
	const batches: string[][] = [];
	for (let at = 0; at < files.length; at += 12) batches.push(files.slice(at, at + 12));
	const found = await Promise.all(batches.map((batch) => filePicturesOf(locale, batch, signal)));
	return found.flat().slice(0, MAX_IMAGES);
}

/** How many things a property may name and still have their names looked up, so that an order that needs the names can choose among them. */
const LOOKUP = 24;
/** Photographs are JPEG; a map or a chart beside a person's article is not a picture of them. */
const PHOTO = /\.jpe?g$/i;
/** How a file is named when it shows a paper, a drawing or a building rather than the person whose article holds it. */
const NOT_A_PORTRAIT = /certificat|document|letter|signature|logo|(?<![a-z])map(?![a-z])|chart|diagram|stamp|cover|poster|banner|plaque|house|building|grave|tomb|签名|证书|文件|地图|图表|封面|邮票|故居|墓/i;

/** Whether an article picture can be a picture of a person. */
function ofPerson(image: InfoboxImage): boolean {
	if (!PHOTO.test(image.src)) return false;
	try {
		return !NOT_A_PORTRAIT.test(decodeURIComponent(image.src.split(/[?#]/)[0]!.split("/").pop() ?? ""));
	} catch {
		return true;
	}
}

async function readEntity(id: string, locale: KnowledgeLocale, signal: AbortSignal): Promise<WbEntity | undefined> {
	const body = await fetchJson<WbEntities>(
		wikidataApi({ action: "wbgetentities", ids: id, props: "claims|labels|descriptions", languages: locale.labels.join("|") }),
		step(signal),
	);
	return body.entities?.[id] ?? undefined;
}

async function describe(entity: WbEntity, locale: KnowledgeLocale, signal: AbortSignal): Promise<Pick<Infobox, "subtitle" | "attributes" | "related">> {
	// For a reader who asked for a script (simplified Chinese), only a description in that script will do.
	const subtitle = firstName(entity.descriptions, locale.variant ? locale.labels.slice(0, 2) : locale.labels);
	// Every thing the card could name is looked up together: whichever of them its orderings may put in the fact table, and the related cards'.
	const named = FACTS.flatMap((spec) => spec.parts.flatMap((part) => (part.kind === "item" ? itemIds(entity, part).slice(0, LOOKUP) : [])));
	const nobody = new Set<string>();
	const wanted = [...new Set([...named, ...relatedIds(entity, nobody), ...relatedIds(entity, new Set(named))])].slice(0, 96);
	const names = new Map<string, WbEntity>();
	for (let at = 0; at < wanted.length; at += 48) {
		const batch = wanted.slice(at, at + 48);
		const body = await fetchJson<WbEntities>(
			wikidataApi({
				action: "wbgetentities",
				ids: batch.join("|"),
				props: "labels|descriptions|sitelinks",
				languages: locale.labels.join("|"),
				sitefilter: `${locale.wiki}wiki`,
			}),
			step(signal),
		);
		for (const [id, entry] of Object.entries(body.entities ?? {})) {
			if (entry) names.set(id, entry);
		}
	}
	const { facts, shown } = factTable(entity, names, locale);
	const base = { subtitle, ...(facts.length > 0 ? { attributes: facts } : {}) };

	const related: (InfoboxRelated & { page: string; repeat: boolean })[] = [];
	for (const id of relatedIds(entity, shown)) {
		const entry = names.get(id);
		const page = entry?.sitelinks?.[`${locale.wiki}wiki`]?.title;
		const title = firstName(entry?.labels, locale.labels) ?? page;
		// Only what has an article can be linked and pictured.
		if (!page || !title) continue;
		const description = firstName(entry?.descriptions, locale.labels);
		related.push({
			title,
			page,
			repeat: shown.has(id),
			url: `https://${locale.wiki}.wikipedia.org/wiki/${encodeURIComponent(page.replace(/ /g, "_"))}`,
			...(description ? { description } : {}),
		});
	}
	// New faces before repeats of the fact table, unless there are too few of them to fill the row.
	const fresh = related.filter((item) => !item.repeat);
	const chosen = (fresh.length >= 3 ? fresh : related).slice(0, MAX_RELATED);
	if (chosen.length < 2) return base;
	const pictures = await fetchJson<WikiQuery>(
		wikiApi(locale, { action: "query", titles: chosen.map((item) => item.page).join("|"), prop: "pageimages", pithumbsize: "240", pilimit: "max" }),
		step(signal),
	);
	const thumbs = new Map(
		(pictures.query?.pages ?? []).map((page) => [page.title, picture(page.thumbnail?.source, page.thumbnail?.width, page.thumbnail?.height, 60)?.src]),
	);
	return {
		...base,
		related: chosen.map(({ page, repeat: _repeat, ...item }) => {
			const thumbnail = thumbs.get(page);
			return { ...item, ...(thumbnail ? { thumbnail } : {}) };
		}),
	};
}

/** The card with everything the APIs could add; never throws. */
async function collect(box: Infobox, locale: KnowledgeLocale, signal: AbortSignal): Promise<Infobox> {
	const out: Infobox = { ...box };
	const lead = await fetchJson<WikiQuery>(
		wikiApi(locale, {
			action: "query",
			titles: box.title,
			redirects: "1",
			prop: "extracts|pageimages|pageprops|description",
			exintro: "1",
			explaintext: "1",
			exchars: "1200",
			pithumbsize: "800",
			ppprop: "wikibase_item",
		}),
		step(signal),
	);
	const page = lead.query?.pages?.[0];
	if (!page || page.missing) return out;
	if (page.description) out.subtitle = normalizeWhitespace(page.description);
	const extract = normalizeWhitespace(page.extract ?? "");
	if (extract.length > out.content.length) out.content = extract;
	const main = picture(page.thumbnail?.source, page.thumbnail?.width, page.thumbnail?.height, 120);
	if (main) out.thumbnail = main.src;
	const item = page.pageprops?.wikibase_item;
	// The article's other pictures take the longest of anything asked here. Nothing
	// waits for them but the pictures themselves: the facts are collected meanwhile.
	const parsing = soft(articlePictures(locale, page.title ?? box.title, signal));
	const entity = item ? await soft(readEntity(item, locale, signal)) : undefined;
	// A person is shown in pictures of themselves: Wikidata's own first, then such photographs of the article.
	const person = entity ? isPerson(entity) : false;
	let likeness: InfoboxImage[] = [];
	if (entity) {
		const [details, portraits] = await Promise.all([soft(describe(entity, locale, signal)), soft(filePicturesOf(locale, person ? depictionFiles(entity) : [], signal))]);
		likeness = portraits ?? [];
		if (details) {
			// Wikidata describes a subject in the reader's own script; the article's
			// short description is not always converted to it. Otherwise the article's own wins.
			if (details.subtitle && (locale.variant || !out.subtitle)) out.subtitle = details.subtitle;
			// The name as the reader's language writes it: "蒋介石", where the article is titled "蔣中正".
			const name = locale.variant ? firstName(entity.labels, locale.labels.slice(0, 2)) : undefined;
			if (name) out.title = name;
			if (details.attributes) out.attributes = details.attributes;
			if (details.related) out.related = details.related;
		}
	}
	if (locale.variant) await soft(localize(out, locale, signal));
	const pictures = (await parsing) ?? [];
	const images = person ? gallery([main, ...likeness, ...pictures.filter(ofPerson)]) : gallery([main, ...pictures]);
	if (images.length > 0) out.images = images;
	return out;
}

/** The card's own words in the reader's script: its name, description, facts and the names it suggests. */
async function localize(out: Infobox, locale: KnowledgeLocale, signal: AbortSignal): Promise<void> {
	const facts = out.attributes ?? [];
	const related = out.related ?? [];
	const converted = await toSimplified(
		[out.title, out.subtitle ?? "", ...facts.map((fact) => fact.value), ...related.flatMap((item) => [item.title, item.description ?? ""])],
		signal,
	);
	const inScript = (line: string) => converted.get(normalizeWhitespace(line)) ?? line;
	out.title = inScript(out.title);
	if (out.subtitle) out.subtitle = inScript(out.subtitle);
	for (const fact of facts) fact.value = inScript(fact.value);
	for (const item of related) {
		item.title = inScript(item.title);
		if (item.description) item.description = inScript(item.description);
	}
}

/** True when the lookup added something worth remembering for the next person who asks. */
function learned(before: Infobox, after: Infobox): boolean {
	return (
		Boolean(after.subtitle) ||
		(after.images?.length ?? 0) > 1 ||
		(after.attributes?.length ?? 0) > 0 ||
		(after.related?.length ?? 0) > 0 ||
		after.content !== before.content ||
		after.thumbnail !== before.thumbnail
	);
}

export interface KnowledgeDeps {
	cache?: LaneCache;
	signal?: AbortSignal;
}

/**
 * Fills a Wikipedia card in from the article and from Wikidata. The result is
 * cached by language and title, so the APIs are asked once per subject a week.
 */
export async function enrichKnowledge(box: Infobox, language: string, deps: KnowledgeDeps = {}): Promise<Infobox> {
	const locale = knowledgeLocale(language);
	const key = ["knowledge", "v3", locale.wiki, locale.variant ?? "", box.title].join("|");
	return once(key, async () => {
		try {
			const hit = await deps.cache?.get(key);
			if (hit) return JSON.parse(hit) as Infobox;
		} catch {
			// A corrupt entry is a miss.
		}
		const signal = AbortSignal.any([AbortSignal.timeout(BUDGET_MS), ...(deps.signal ? [deps.signal] : [])]);
		const out = await soft(collect(box, locale, signal));
		const card = out ?? box;
		// A lookup that learned nothing is not kept: the next reader gives it another chance.
		if (out && learned(box, card)) {
			try {
				await deps.cache?.put(key, JSON.stringify(card), TTL_SECONDS);
			} catch {
				// A broken cache must never break a search.
			}
		}
		return card;
	});
}
