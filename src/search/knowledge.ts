/**
 * The knowledge card: what the free Wikipedia and Wikidata APIs know about
 * the article a search led with. The Worker asks both itself, so the reader
 * needs no access to either site, and every picture is served by the image
 * route. Nothing here is required: a part that fails or runs out of time is
 * simply left out, and the card keeps what it already had.
 */
import { once, type LaneCache } from "./cache.ts";
import { fetchJson, type FetchOptions } from "./fetch.ts";
import type { Infobox, InfoboxImage, InfoboxRelated } from "./searxng.ts";
import { decodeEntities, hostOf, normalizeWhitespace } from "./text.ts";

/** Pictures on a card: the lead one, then others from the article. */
const MAX_IMAGES = 6;
const MAX_FACTS = 8;
const MAX_RELATED = 6;
/** A property with more statements than this lists things (every member of a body); it is not a fact. */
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
	const traditional = /hant|tw|hk|mo/i.test(tag);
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

interface FactPart {
	property: string;
	kind: "time" | "item" | "quantity" | "url";
	limit?: number;
}

interface FactSpec {
	/** Chinese and English names, in that order. */
	label: [string, string];
	/** What fills the line, in order: a date, then the place it happened. */
	parts: FactPart[];
}

/** In the order a card shows them: who someone is before what they wrote. */
const FACTS: FactSpec[] = [
	{ label: ["出生", "Born"], parts: [{ property: "P569", kind: "time" }, { property: "P19", kind: "item" }] },
	{ label: ["逝世", "Died"], parts: [{ property: "P570", kind: "time" }, { property: "P20", kind: "item" }] },
	{ label: ["国籍", "Nationality"], parts: [{ property: "P27", kind: "item", limit: 3 }] },
	{ label: ["职业", "Occupation"], parts: [{ property: "P106", kind: "item", limit: 3 }] },
	{ label: ["职位", "Position"], parts: [{ property: "P39", kind: "item", limit: 2 }] },
	{ label: ["政党", "Political party"], parts: [{ property: "P102", kind: "item", limit: 2 }] },
	{ label: ["配偶", "Spouse"], parts: [{ property: "P26", kind: "item", limit: 4 }] },
	{ label: ["子女", "Children"], parts: [{ property: "P40", kind: "item", limit: 6 }] },
	{ label: ["毕业院校", "Education"], parts: [{ property: "P69", kind: "item", limit: 2 }] },
	{ label: ["代表作", "Notable work"], parts: [{ property: "P800", kind: "item", limit: 3 }] },
	{ label: ["创立", "Founded"], parts: [{ property: "P571", kind: "time" }] },
	{ label: ["创始人", "Founder"], parts: [{ property: "P112", kind: "item", limit: 4 }] },
	{ label: ["总部", "Headquarters"], parts: [{ property: "P159", kind: "item", limit: 2 }] },
	{ label: ["员工数", "Employees"], parts: [{ property: "P1128", kind: "quantity" }] },
	{ label: ["官方网站", "Official website"], parts: [{ property: "P856", kind: "url" }] },
	{ label: ["所在地", "Location"], parts: [{ property: "P276", kind: "item", limit: 2 }, { property: "P131", kind: "item", limit: 2 }] },
	{ label: ["国家", "Country"], parts: [{ property: "P17", kind: "item", limit: 2 }] },
	{ label: ["人口", "Population"], parts: [{ property: "P1082", kind: "quantity" }] },
	{ label: ["面积", "Area"], parts: [{ property: "P2046", kind: "quantity" }] },
	{ label: ["首都", "Capital"], parts: [{ property: "P36", kind: "item", limit: 2 }] },
	{ label: ["官方语言", "Official language"], parts: [{ property: "P37", kind: "item", limit: 6 }] },
	{ label: ["货币", "Currency"], parts: [{ property: "P38", kind: "item", limit: 2 }] },
	{ label: ["作者", "Author"], parts: [{ property: "P50", kind: "item", limit: 3 }] },
	{ label: ["导演", "Director"], parts: [{ property: "P57", kind: "item", limit: 2 }] },
	{ label: ["发行", "Released"], parts: [{ property: "P577", kind: "time" }] },
	{ label: ["主演", "Starring"], parts: [{ property: "P161", kind: "item", limit: 4 }] },
	{ label: ["平台", "Platform"], parts: [{ property: "P400", kind: "item", limit: 4 }] },
	{ label: ["开发者", "Developer"], parts: [{ property: "P178", kind: "item", limit: 2 }] },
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

/** The things a property points at, or nothing when it is a list rather than a fact. */
function itemIds(entity: WbEntity, property: string, limit: number): string[] {
	const claims = entity.claims?.[property] ?? [];
	if (claims.length === 0 || claims.length > LIST_LIKE) return [];
	const out: string[] = [];
	for (const claim of current(claims)) {
		const id = valueOf(claim)?.id;
		if (id && !out.includes(id)) out.push(id);
		if (out.length >= limit) break;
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

function renderPart(entity: WbEntity, part: FactPart, names: Map<string, WbEntity>, locale: KnowledgeLocale): { text: string; url?: string }[] {
	const claims = entity.claims?.[part.property] ?? [];
	if (part.kind === "item") {
		return itemIds(entity, part.property, part.limit ?? 1).flatMap((id) => {
			const label = firstName(names.get(id)?.labels, locale.labels);
			return label ? [{ text: label }] : [];
		});
	}
	const claim = current(claims)[0];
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

/** The lines of the card's fact table, best first and at most `MAX_FACTS`. */
export function knowledgeFacts(entity: WbEntity, names: Map<string, WbEntity>, locale: KnowledgeLocale): NonNullable<Infobox["attributes"]> {
	const facts: NonNullable<Infobox["attributes"]> = [];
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
		const url = lines.flat().find((item) => item.url)?.url;
		facts.push({ label: spec.label[zh ? 0 : 1], value, ...(url ? { url } : {}) });
	}
	return facts;
}

/** Things worth a card under "people also search for", skipping what the fact table already names when it can. */
export function relatedIds(entity: WbEntity, shown: ReadonlySet<string>): string[] {
	const fresh: string[] = [];
	const repeats: string[] = [];
	for (const property of RELATED) {
		for (const id of itemIds(entity, property, MAX_RELATED)) {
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

/** Other pictures from the article, in the order it shows them: the infobox portrait first, the rest below. */
async function articlePictures(locale: KnowledgeLocale, title: string, signal: AbortSignal): Promise<InfoboxImage[]> {
	// A parsed page names its pictures without the namespace they live in.
	const parsed = await fetchJson<WikiQuery>(wikiApi(locale, { action: "parse", page: title, redirects: "1", prop: "images" }), step(signal));
	const files = (parsed.parse?.images ?? [])
		.filter((name) => PICTURE_FILE.test(name))
		.slice(0, 36)
		.map((name) => `File:${name}`);
	const out: InfoboxImage[] = [];
	// Twelve long names at a time keeps the request address short.
	for (let at = 0; at < files.length && out.length < MAX_IMAGES; at += 12) {
		const batch = files.slice(at, at + 12);
		const body = await fetchJson<WikiQuery>(
			wikiApi(locale, { action: "query", titles: batch.join("|"), prop: "imageinfo", iiprop: "url|size|mime", iiurlwidth: "480" }),
			step(signal),
		);
		const byTitle = new Map((body.query?.pages ?? []).map((page) => [page.title, page]));
		for (const name of batch) {
			const info = byTitle.get(name)?.imageinfo?.[0];
			// Icons, flags and letterheads are vector art or small; a photo is none of those.
			if (!info || !PICTURE_MIME.test(info.mime ?? "")) continue;
			const ratio = (info.width ?? 0) / Math.max(1, info.height ?? 1);
			if ((info.width ?? 0) < 400 || (info.height ?? 0) < 240 || ratio < 0.4 || ratio > 3.2) continue;
			const image = picture(info.thumburl, info.thumbwidth, info.thumbheight, 200);
			if (image) out.push(image);
		}
	}
	return out;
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
	// Every thing the card could name is looked up together: the fact table's and the related cards'.
	const shown = new Set(FACTS.flatMap((spec) => spec.parts.flatMap((part) => (part.kind === "item" ? itemIds(entity, part.property, part.limit ?? 1) : []))));
	const wanted = [...new Set([...shown, ...relatedIds(entity, shown)])].slice(0, 96);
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
	const facts = knowledgeFacts(entity, names, locale);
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
	const [pictures, entity] = await Promise.all([
		soft(articlePictures(locale, page.title ?? box.title, signal)),
		item ? soft(readEntity(item, locale, signal)) : Promise.resolve(undefined),
	]);
	if (main || (pictures && pictures.length > 0)) {
		const seen = new Set<string>();
		const images: InfoboxImage[] = [];
		for (const image of [main, ...(pictures ?? [])]) {
			if (!image) continue;
			const file = fileOf(image.src);
			if (seen.has(file)) continue;
			seen.add(file);
			images.push(image);
		}
		if (images.length > 0) out.images = images.slice(0, MAX_IMAGES);
	}
	if (entity) {
		const details = await soft(describe(entity, locale, signal));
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
	return out;
}

// ---------------------------------------------------------------------------
// Script
// ---------------------------------------------------------------------------

/** The words of one parsed paragraph, without what the parser put around them. */
function paragraph(html: string): string {
	return normalizeWhitespace(decodeEntities(html.replace(/<[^>]+>/g, "")));
}

/**
 * The same words in the script the reader asked for. Wikidata's Chinese and
 * the titles of articles are kept in the script their editors wrote them in,
 * so Wikipedia is asked to convert: handed a few lines to parse, it converts
 * them like any page text. One paragraph per string, so one request is enough.
 */
async function reScript(lines: string[], locale: KnowledgeLocale, signal: AbortSignal): Promise<Map<string, string>> {
	const unique = [...new Set(lines.map((line) => normalizeWhitespace(line)).filter(Boolean))];
	const body = await fetchJson<{ parse?: { text?: string } }>(
		wikiApi(locale, {
			action: "parse",
			contentmodel: "wikitext",
			text: unique.join("\n\n"),
			prop: "text",
			disablelimitreport: "1",
			disableeditsection: "1",
			disabletoc: "1",
			wrapoutputclass: "",
		}),
		step(signal),
	);
	const paragraphs = [...(body.parse?.text ?? "").matchAll(/<p>([\s\S]*?)<\/p>/g)].map((match) => paragraph(match[1] ?? ""));
	// A line the parser took apart says nothing about which answer is whose: then nothing is converted.
	if (paragraphs.length !== unique.length) return new Map();
	return new Map(unique.map((line, index) => [line, paragraphs[index]!]));
}

/** The card's own words in the reader's script: its name, description, facts and the names it suggests. */
async function localize(out: Infobox, locale: KnowledgeLocale, signal: AbortSignal): Promise<void> {
	const facts = out.attributes ?? [];
	const related = out.related ?? [];
	const converted = await reScript(
		[out.title, out.subtitle ?? "", ...facts.map((fact) => fact.value), ...related.flatMap((item) => [item.title, item.description ?? ""])],
		locale,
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
	const key = ["knowledge", "v2", locale.wiki, locale.variant ?? "", box.title].join("|");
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
