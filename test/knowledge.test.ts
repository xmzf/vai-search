import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { clearMemoryCache, memoryLaneCache, type LaneCache } from "../src/search/cache.ts";
import { enrichKnowledge, formatQuantity, formatWikidataTime, knowledgeFacts, knowledgeLocale, relatedIds } from "../src/search/knowledge.ts";
import type { Infobox } from "../src/search/searxng.ts";
import { mockFetch, type Responder } from "./helpers.ts";
import { beforeEach } from "node:test";

beforeEach(() => clearMemoryCache());

test("the language of a search decides which Wikipedia is asked, in which script, and how dates read", () => {
	assert.deepEqual(knowledgeLocale("zh-CN"), { wiki: "zh", labels: ["zh-cn", "zh-hans", "zh", "zh-hant", "en"], style: "zh", variant: "zh-cn" });
	assert.deepEqual(knowledgeLocale("zh-Hant-TW"), { wiki: "zh", labels: ["zh-hant", "zh-tw", "zh-hk", "zh", "en"], style: "zh" });
	assert.deepEqual(knowledgeLocale("pt-BR"), { wiki: "pt", labels: ["pt-br", "pt", "en"], style: "en" });
	assert.deepEqual(knowledgeLocale("auto"), { wiki: "en", labels: ["en", "en", "en"], style: "en" });
});

test("Wikidata times come out at the precision they were recorded in", () => {
	assert.equal(formatWikidataTime("+1887-10-31T00:00:00Z", 11, "zh"), "1887年10月31日");
	assert.equal(formatWikidataTime("+1887-10-31T00:00:00Z", 11, "en"), "Oct 31, 1887");
	assert.equal(formatWikidataTime("+1945-00-00T00:00:00Z", 9, "zh"), "1945年");
	assert.equal(formatWikidataTime("+1945-00-00T00:00:00Z", 9, "en"), "1945");
	assert.equal(formatWikidataTime("+1945-04-00T00:00:00Z", 10, "en"), "Apr 1945");
	assert.equal(formatWikidataTime("+1880-00-00T00:00:00Z", 8, "en"), "1880s");
	assert.equal(formatWikidataTime("+1880-00-00T00:00:00Z", 8, "zh"), "1880年代");
	assert.equal(formatWikidataTime("+1750-00-00T00:00:00Z", 7, "en"), "18th century");
	assert.equal(formatWikidataTime("-0500-00-00T00:00:00Z", 9, "zh"), "前500年");
	assert.equal(formatWikidataTime("-0500-00-00T00:00:00Z", 9, "en"), "500 BC");
	// A time that is not known is not shown as year zero.
	assert.equal(formatWikidataTime("+0000-00-00T00:00:00Z", 0, "en"), null);
	assert.equal(formatWikidataTime(undefined, 11, "en"), null);
});

test("counts are written the way people say them, with their unit", () => {
	assert.equal(formatQuantity("+1400000000", "1", "zh"), "14亿");
	assert.equal(formatQuantity("+1400000000", "1", "en"), "1.4B");
	assert.equal(formatQuantity("+9600000", "http://www.wikidata.org/entity/Q712226", "zh"), "960万平方公里");
	assert.equal(formatQuantity("+9600000", "http://www.wikidata.org/entity/Q712226", "en"), "9.6M km²");
	assert.equal(formatQuantity("+44000", "1", "en"), "44K");
	assert.equal(formatQuantity("+8848", "http://www.wikidata.org/entity/Q11573", "en"), "8,848 m");
	assert.equal(formatQuantity("+193", "1", "en"), "193");
	assert.equal(formatQuantity("+1500", "1", "zh"), "1500");
	assert.equal(formatQuantity("nonsense", "1", "en"), null);
});

/** A Wikidata statement. */
function claim(value: unknown, rank: "preferred" | "normal" | "deprecated" = "normal", qualifiers?: Record<string, { datavalue: { value: unknown } }[]>): Record<string, unknown> {
	return { rank, mainsnak: { datavalue: { value } }, ...(qualifiers ? { qualifiers } : {}) };
}

const TIME = (time: string, precision: number) => ({ time, precision });
const item = (id: string, extra: Record<string, unknown> = {}) => ({ id, ...extra });
/** What says when a statement started, and when it stopped being true. */
const from = (time: string, precision = 11) => ({ P580: [{ datavalue: { value: TIME(time, precision) } }] });
const until = (time: string, precision = 11) => ({ P582: [{ datavalue: { value: TIME(time, precision) } }] });

const PHYSICIST = {
	claims: {
		P31: [claim(item("Q5"))],
		P569: [claim(TIME("+1879-03-14T00:00:00Z", 11))],
		P19: [claim(item("Q3012"))],
		P570: [claim(TIME("+1955-04-18T00:00:00Z", 11))],
		P20: [claim(item("Q48818"))],
		// Einstein's citizenships as Wikidata records them, in the order they were entered: stateless, Swiss for good,
		// Cisleithanian for a year, Weimar German, American for good, Württembergian until he gave it up.
		P27: [
			claim(item("Q15920945"), "normal", { ...from("+1896-01-28T00:00:00Z"), ...until("+1901-02-21T00:00:00Z") }),
			claim(item("Q39"), "normal", from("+1901-02-21T00:00:00Z")),
			claim(item("Q533534"), "normal", { ...from("+1911-04-01T00:00:00Z"), ...until("+1912-09-30T00:00:00Z") }),
			claim(item("Q41304"), "normal", { ...from("+1918-00-00T00:00:00Z", 9), ...until("+1933-00-00T00:00:00Z", 9) }),
			claim(item("Q30"), "normal", from("+1940-10-01T00:00:00Z")),
			claim(item("Q159631"), "normal", until("+1896-01-28T00:00:00Z")),
		],
		// Fourteen occupations, more than a list of offices would have: a patent examiner for five years, a university teacher
		// for good, and the rest undated.
		P106: [
			claim(item("Q2896489"), "normal", { ...from("+1901-00-00T00:00:00Z", 9), ...until("+1906-00-00T00:00:00Z", 9) }),
			claim(item("Q1622272"), "normal", from("+1909-00-00T00:00:00Z", 9)),
			claim(item("Q19350898")),
			claim(item("Q169470")),
			claim(item("Q121594")),
			...Array.from({ length: 9 }, (_, index) => claim(item(`Q${9000 + index}`))),
		],
		// A professorship is an occupation here, not an office.
		P39: [claim(item("Q121594"), "normal", from("+1911-00-00T00:00:00Z", 9))],
		P18: [claim("Einstein 1921 by F Schmutzer - restoration.jpg"), claim("Einstein 1947.jpg", "preferred")],
		P26: [claim(item("Q62408")), claim(item("Q1192955"), "preferred")],
		P856: [claim("https://www.einstein.info/"), claim("not a link")],
		P1128: [claim({ amount: "+1500", unit: "1" }, "normal", { P585: [{ datavalue: { value: TIME("+2023-00-00T00:00:00Z", 9) } }] })],
		P22: [claim(item("Q104889"))],
		P25: [claim(item("Q77132"))],
		P3373: [claim(item("Q62411")), claim(item("Q5"))],
		P800: [claim(item("Q199218"))],
	},
	labels: { en: { value: "Albert Einstein" } },
	descriptions: { en: { value: "German-born theoretical physicist" }, "zh-cn": { value: "理论物理学家" }, de: { value: "Physiker" } },
};

const NAMES: Record<string, { labels: Record<string, { value: string }>; sitelinks?: Record<string, { title: string }> }> = {
	Q3012: { labels: { en: { value: "Ulm" } } },
	Q48818: { labels: { en: { value: "Princeton" } } },
	Q15920945: { labels: { en: { value: "statelessness" } } },
	Q39: { labels: { en: { value: "Switzerland" } } },
	Q533534: { labels: { en: { value: "Cisleithania" } } },
	Q41304: { labels: { en: { value: "Weimar Republic" } } },
	Q30: { labels: { en: { value: "United States" } } },
	Q159631: { labels: { en: { value: "Kingdom of Württemberg" } } },
	Q2896489: { labels: { en: { value: "patent examiner" } } },
	Q1622272: { labels: { en: { value: "university teacher" } } },
	Q19350898: { labels: { en: { value: "theoretical physicist" } } },
	Q169470: { labels: { en: { value: "physicist" } } },
	Q121594: { labels: { en: { value: "professor" } } },
	Q62408: { labels: { en: { value: "Mileva Marić" }, de: { value: "Mileva Marić" } }, sitelinks: { enwiki: { title: "Mileva Marić" } } },
	Q1192955: { labels: { en: { value: "Elsa Einstein" } }, sitelinks: { enwiki: { title: "Elsa Einstein" } } },
	Q104889: { labels: { en: { value: "Hermann Einstein" } }, sitelinks: { enwiki: { title: "Hermann Einstein" } } },
	Q77132: { labels: { en: { value: "Pauline Koch" } }, sitelinks: { enwiki: { title: "Pauline Koch" } } },
	Q62411: { labels: { en: { value: "Maja Einstein" } }, sitelinks: { enwiki: { title: "Maja Einstein" } } },
	Q199218: { labels: { en: { value: "theory of relativity" } }, sitelinks: { enwiki: { title: "Theory of relativity" } } },
	Q5: { labels: { en: { value: "human" } }, sitelinks: { enwiki: { title: "Human" } } },
};

const names = new Map(Object.entries(NAMES));
const ENGLISH = knowledgeLocale("en");
const CHINESE = knowledgeLocale("zh-CN");

test("the fact table keeps to what counts: what is still held, the occupation the description names, no unknown labels", () => {
	const facts = knowledgeFacts(PHYSICIST, names, ENGLISH);
	assert.deepEqual(facts, [
		{ label: "Born", value: "Mar 14, 1879, Ulm" },
		{ label: "Died", value: "Apr 18, 1955, Princeton" },
		// Not the first three as entered: stateless, Swiss and Cisleithanian for a year.
		{ label: "Nationality", value: "Switzerland, United States" },
		// The description says "theoretical physicist", so that leads; "physicist" would say it twice.
		{ label: "Occupation", value: "theoretical physicist, university teacher, professor" },
		{ label: "Notable work", value: "theory of relativity" },
		{ label: "Spouse", value: "Elsa Einstein" },
		{ label: "Employees", value: "1,500 (2023)" },
		// A link comes after everything else the card knows.
		{ label: "Official website", value: "einstein.info", url: "https://www.einstein.info/" },
	]);
	// Professor is an occupation, not a second line saying it again.
	assert.ok(!facts.some((fact) => fact.label === "Position"));
	// The same statements in Chinese, for a search made in Chinese.
	assert.deepEqual(
		knowledgeFacts(PHYSICIST, new Map([["Q3012", { labels: { "zh-cn": { value: "乌尔姆" } } }]]), CHINESE).slice(0, 1),
		[{ label: "出生", value: "1879年3月14日，乌尔姆" }],
	);
});

test("occupations are listed as a reader would name them, however many Wikidata records", () => {
	const chinese = {
		claims: { P106: PHYSICIST.claims.P106 },
		labels: { "zh-cn": { value: "阿尔伯特·爱因斯坦" } },
		descriptions: { "zh-cn": { value: "德裔美国物理学家，相对论创立者" } },
	};
	const labels: Record<string, string> = { Q2896489: "专利审查员", Q1622272: "大学教师", Q19350898: "理论物理学家", Q169470: "物理学家", Q121594: "教授" };
	const named = new Map(Object.entries(labels).map(([id, value]) => [id, { labels: { "zh-cn": { value } } }]));
	// "物理学家" is the described name, so it leads and "理论物理学家" would say it twice; the patent office comes last.
	assert.deepEqual(knowledgeFacts(chinese, named, CHINESE), [{ label: "职业", value: "物理学家、大学教师、教授" }]);
	// What the description names first comes first, wherever Wikidata lists it.
	const singer = {
		claims: { P106: [claim(item("Q33999")), claim(item("Q7366")), claim(item("Q36844")), claim(item("Q2526255"))] },
		descriptions: { "zh-cn": { value: "华语流行乐男歌手、音乐人、演员、导演、编剧" } },
	};
	const stage = new Map(
		Object.entries({ Q33999: "演员", Q7366: "歌手", Q36844: "导演", Q2526255: "作曲家" }).map(([id, value]) => [id, { labels: { "zh-cn": { value } } }]),
	);
	assert.deepEqual(knowledgeFacts(singer, stage, CHINESE), [{ label: "职业", value: "歌手、演员、导演" }]);
});

test("a nationality kept for life is named before those given up, and an office held longest before the rest", () => {
	const labels = (values: Record<string, string>) => new Map(Object.entries(values).map(([id, value]) => [id, { labels: { en: { value } } }]));
	const immigrant = { claims: { P27: [claim(item("Q148"), "normal", until("+2000-01-01T00:00:00Z")), claim(item("Q30"), "normal", from("+2000-01-01T00:00:00Z"))] } };
	// One citizenship now: the one before it is worth naming with it.
	assert.deepEqual(knowledgeFacts(immigrant, labels({ Q148: "China", Q30: "United States" }), ENGLISH), [{ label: "Nationality", value: "United States, China" }]);
	// Barack Obama's offices: President for eight years, Illinois senator for eight, United States senator twice, president-elect for ten weeks.
	const senator = {
		claims: {
			P39: [
				claim(item("Q11696"), "normal", { ...from("+2009-01-20T00:00:00Z"), ...until("+2017-01-20T00:00:00Z") }),
				claim(item("Q20058778"), "normal", { ...from("+1997-01-08T00:00:00Z"), ...until("+2004-11-04T00:00:00Z") }),
				claim(item("Q4416090"), "normal", { ...from("+2005-01-03T00:00:00Z"), ...until("+2007-01-03T00:00:00Z") }),
				claim(item("Q4416090"), "normal", { ...from("+2007-01-03T00:00:00Z"), ...until("+2008-11-16T00:00:00Z") }),
				claim(item("Q1467287"), "normal", { ...from("+2008-11-04T00:00:00Z"), ...until("+2009-01-20T00:00:00Z") }),
			],
		},
	};
	assert.deepEqual(knowledgeFacts(senator, labels({ Q11696: "President of the United States", Q20058778: "Illinois senator", Q4416090: "United States senator", Q1467287: "President-elect" }), ENGLISH), [
		{ label: "Position", value: "President of the United States, Illinois senator" },
	]);
});

test("a country has a capital, a province a seat of government, and a city an administrative centre", () => {
	const places = new Map(
		Object.entries({
			Q60: ["华盛顿哥伦比亚特区", "Washington, D.C."],
			Q4970: ["杭州市", "Hangzhou"],
			Q5876: ["上城区", "Shangcheng District"],
			Q30: ["美国", "United States"],
		}).map(([id, [zh, en]]) => [id, { labels: { "zh-cn": { value: zh }, en: { value: en } } }]),
	);
	const seats = (claims: Record<string, ReturnType<typeof claim>[]>, locale = CHINESE) => knowledgeFacts({ claims }, places, locale);
	assert.deepEqual(seats({ P36: [claim(item("Q60"))] }), [{ label: "首都", value: "华盛顿哥伦比亚特区" }]);
	assert.deepEqual(seats({ P36: [claim(item("Q4970"))], P17: [claim(item("Q30"))] }), [
		{ label: "国家", value: "美国" },
		{ label: "首府", value: "杭州市" },
	]);
	assert.deepEqual(seats({ P36: [claim(item("Q5876"))], P131: [claim(item("Q30"))] }), [
		{ label: "所在地", value: "美国" },
		{ label: "行政中心", value: "上城区" },
	]);
	assert.deepEqual(seats({ P36: [claim(item("Q5876"))], P131: [claim(item("Q30"))] }, ENGLISH), [
		{ label: "Location", value: "United States" },
		{ label: "Administrative seat", value: "Shangcheng District" },
	]);
	// A line that would say what a line already said is left out.
	assert.deepEqual(seats({ P131: [claim(item("Q30"))], P17: [claim(item("Q30"))], P36: [claim(item("Q4970"))] }, ENGLISH), [
		{ label: "Location", value: "United States" },
		{ label: "Capital", value: "Hangzhou" },
	]);
});

test("a card with too many facts shows the first eight, and one with none shows none", () => {
	const busy = { ...PHYSICIST, claims: { ...PHYSICIST.claims } };
	const eight = knowledgeFacts(busy, names, ENGLISH);
	assert.ok(eight.length <= 8);
	assert.deepEqual(knowledgeFacts({ claims: {} }, names, ENGLISH), []);
	// A thing with no label in a language the reader reads is left out rather than shown as a number.
	assert.deepEqual(knowledgeFacts({ claims: { P19: [claim(item("Qunknown"))] } }, names, ENGLISH), []);
});

test("related cards start with the people around a subject, never the subject's class, and leave the fact table's names for last", () => {
	const shown = new Set(["Q1192955"]);
	assert.deepEqual(relatedIds(PHYSICIST, shown), ["Q104889", "Q77132", "Q62411", "Q199218", "Q1192955"]);
	// The subject itself is never a suggestion.
	assert.ok(!relatedIds(PHYSICIST, new Set()).includes("Q42"));
});

// ---------------------------------------------------------------------------
// The whole lookup
// ---------------------------------------------------------------------------

const PAGE = "Albert Einstein";
const LEAD_PICTURE = "https://upload.wikimedia.org/wikipedia/commons/d/d3/Albert_Einstein_Head_cleaned.jpg?utm_source=en.wikipedia.org";
const OTHER_PICTURE = "https://upload.wikimedia.org/wikipedia/commons/thumb/d/d3/Einstein_1921.jpg/480px-Einstein_1921.jpg";
const PORTRAIT = "https://upload.wikimedia.org/wikipedia/commons/thumb/5/5b/Einstein_1947.jpg/480px-Einstein_1947.jpg";

/** What Wikipedia and Wikidata answer for the physicist, on whichever Wikipedia is asked. */
function wikimedia(url: URL): Response | undefined {
	const action = url.searchParams.get("action");
	const prop = url.searchParams.get("prop") ?? "";
	const chinese = url.hostname === "zh.wikipedia.org";
	if (url.hostname.endsWith(".wikipedia.org") && action === "query" && prop.includes("description")) {
		return Response.json({
			query: {
				pages: [
					{
						title: PAGE,
						// The article's own short description is in the script its editors wrote it.
						description: chinese ? "德國出生的理論物理學家" : "German-born theoretical physicist (1879–1955)",
						extract: "Albert Einstein was a German-born theoretical physicist who is widely held to be one of the greatest and most influential scientists of all time.",
						pageprops: { wikibase_item: "Q42" },
						thumbnail: { source: LEAD_PICTURE, width: 800, height: 990 },
					},
				],
			},
		});
	}
	// Handed lines to parse, Wikipedia returns them in the script asked for, one paragraph each.
	if (chinese && action === "parse" && url.searchParams.has("text")) {
		const convert = (line: string) => line.replaceAll("愛", "爱").replaceAll("國", "国");
		return Response.json({ parse: { title: "API", text: url.searchParams.get("text")!.split("\n\n").map((line) => `<p>${convert(line)}\n</p>`).join("") } });
	}
	// A parsed page names its pictures without the namespace.
	if (url.hostname.endsWith(".wikipedia.org") && action === "parse") {
		return Response.json({ parse: { title: PAGE, images: ["Albert_Einstein_Head_cleaned.jpg", "Commons-logo.svg", "Tiny.png", "Einstein_1921.jpg", "Chart.png"] } });
	}
	if (url.hostname.endsWith(".wikipedia.org") && prop === "imageinfo") {
		const info: Record<string, Record<string, unknown>> = {
			"File:Albert_Einstein_Head_cleaned.jpg": { thumburl: OTHER_PICTURE.replace("Einstein_1921", "Albert_Einstein_Head_cleaned"), thumbwidth: 480, thumbheight: 594, width: 4000, height: 4940, mime: "image/jpeg" },
			"File:Tiny.png": { thumburl: "https://upload.wikimedia.org/wikipedia/commons/1/1a/Tiny.png", thumbwidth: 100, thumbheight: 100, width: 100, height: 100, mime: "image/png" },
			"File:Einstein_1921.jpg": { thumburl: OTHER_PICTURE, thumbwidth: 480, thumbheight: 320, width: 3000, height: 2000, mime: "image/jpeg" },
			"File:Chart.png": { thumburl: "https://upload.wikimedia.org/wikipedia/commons/2/2b/Chart.png", thumbwidth: 800, thumbheight: 600, width: 1600, height: 1200, mime: "image/png" },
			// The first picture Wikidata keeps is the article's own lead picture, at another size.
			"File:Einstein 1921 by F Schmutzer - restoration.jpg": { thumburl: "https://upload.wikimedia.org/wikipedia/commons/thumb/d/d3/Albert_Einstein_Head_cleaned.jpg/480px-Albert_Einstein_Head_cleaned.jpg", thumbwidth: 480, thumbheight: 594, width: 4000, height: 4940, mime: "image/jpeg" },
			"File:Einstein 1947.jpg": { thumburl: PORTRAIT, thumbwidth: 480, thumbheight: 600, width: 2000, height: 2500, mime: "image/jpeg" },
		};
		return Response.json({ query: { pages: url.searchParams.get("titles")!.split("|").map((title) => ({ title, imageinfo: [info[title]] })) } });
	}
	if (url.hostname.endsWith(".wikipedia.org") && prop === "pageimages") {
		return Response.json({
			query: {
				pages: ["Hermann Einstein", "Pauline Koch", "Maja Einstein", "Theory of relativity"].map((title, index) => ({
					title,
					...(index < 3 ? { thumbnail: { source: `https://upload.wikimedia.org/wikipedia/commons/${index}/thumb.png`, width: 250, height: 250 } } : {}),
				})),
			},
		});
	}
	if (url.hostname === "www.wikidata.org" && url.searchParams.get("props")?.startsWith("claims")) {
		return Response.json({ entities: { Q42: PHYSICIST } });
	}
	if (url.hostname === "www.wikidata.org") {
		return Response.json({ entities: Object.fromEntries(url.searchParams.get("ids")!.split("|").map((id) => [id, NAMES[id] ?? null])) });
	}
	return undefined;
}

const CARD: Infobox = {
	id: "https://en.wikipedia.org/wiki/Albert_Einstein",
	title: PAGE,
	content: "Albert Einstein was a theoretical physicist.",
	thumbnail: null,
	url: "https://en.wikipedia.org/wiki/Albert_Einstein",
};

function counting(): { cache: LaneCache; puts: string[] } {
	const puts: string[] = [];
	const inner = memoryLaneCache();
	return { puts, cache: { get: inner.get, put: async (key, value, ttl) => void (puts.push(`${key}|${ttl}`), await inner.put(key, value, ttl)) } };
}

test("the card picks up its description, pictures, facts and related cards, and asks the APIs once", async (t) => {
	const base = (url: URL) => new Response(`unexpected request: ${url.href}`, { status: 500 });
	const calls = mockFetch(t, (url) => wikimedia(url) ?? base(url));
	const { cache, puts } = counting();

	const card = await enrichKnowledge(CARD, "en", { cache });
	const asked = calls.length;
	assert.deepEqual(card.subtitle, "German-born theoretical physicist (1879–1955)");
	// The lead picture once, then the pictures Wikidata keeps of the person, then the article's photographs;
	// icons, tiny files and a chart are left out.
	assert.deepEqual(card.images?.map((image) => image.src), [LEAD_PICTURE.split("?")[0], PORTRAIT, OTHER_PICTURE]);
	assert.deepEqual(card.images?.[2], { src: OTHER_PICTURE, width: 480, height: 320 });
	assert.equal(card.attributes?.[0]?.label, "Born");
	assert.deepEqual(card.attributes?.[2], { label: "Nationality", value: "Switzerland, United States" });
	assert.equal(card.attributes?.find((fact) => fact.label === "Official website")?.url, "https://www.einstein.info/");
	// Father, mother and sister: the spouse and the notable work are already in the fact table.
	assert.deepEqual(card.related?.map((entry) => entry.title), ["Hermann Einstein", "Pauline Koch", "Maja Einstein"]);
	assert.equal(card.related?.[0]?.thumbnail, "https://upload.wikimedia.org/wikipedia/commons/0/thumb.png");
	assert.equal(card.related?.[2]?.thumbnail, "https://upload.wikimedia.org/wikipedia/commons/2/thumb.png");
	assert.match(card.related?.[0]?.url ?? "", /^https:\/\/en\.wikipedia\.org\/wiki\/Hermann_Einstein$/);
	assert.equal(card.id, CARD.id);
	assert.equal(puts.length, 1, "a card that learned something is kept");
	assert.match(puts[0]!, /^knowledge\|v3\|en\|\|Albert Einstein\|604800$/);

	// The same subject again is answered from the cache, without asking anyone.
	await enrichKnowledge(CARD, "en", { cache });
			assert.equal(calls.length, asked);
	// Nothing is asked to convert text for a reader whose script is the one the APIs already answer in.
	assert.ok(!calls.some((call) => call.url.searchParams.has("text")));
});

test("a lookup that learns nothing is not kept, and a failing API costs the card nothing", async (t) => {
	const calls = mockFetch(t, () => new Response("down", { status: 500 }));
	const { cache, puts } = counting();
	const card = await enrichKnowledge(CARD, "en", { cache });
	assert.deepEqual(card, CARD);
	assert.equal(puts.length, 0, "the next reader gives the API another chance");
	assert.equal(calls.length, 1, "nothing follows a lead that did not answer");

	// The page-wide signal ends the lookup early rather than leaving it running.
	const abort = new AbortController();
	abort.abort();
	const cut = await enrichKnowledge({ ...CARD, title: "Somebody else" }, "en", { signal: abort.signal });
	assert.equal(cut.title, "Somebody else");
});

test("a reader who asked for simplified Chinese gets the description written in that script", async (t) => {
	mockFetch(t, (url) => wikimedia(url) ?? new Response(`unexpected request: ${url.href}`, { status: 500 }));
	// The article's own short description is in traditional characters here; Wikidata's is not.
	const chinese = await enrichKnowledge({ ...CARD, id: "https://zh.wikipedia.org/x", url: "https://zh.wikipedia.org/x", title: "阿尔伯特·爱因斯坦" }, "zh-CN");
	assert.equal(chinese.subtitle, "理论物理学家");
	// Nothing in Chinese was recorded for the places, so the names fall back to English rather than disappear.
	assert.deepEqual(chinese.attributes?.slice(0, 2), [
		{ label: "出生", value: "1879年3月14日，Ulm" },
		{ label: "逝世", value: "1955年4月18日，Princeton" },
	]);
	// No Chinese name is recorded either, so the article keeps its own title.
	assert.equal(chinese.title, "阿尔伯特·爱因斯坦");
});

test("text the APIs keep in another Chinese script comes to a simplified-Chinese reader converted", async (t) => {
	const calls = mockFetch(t, async (url) => {
		const response = wikimedia(url);
		if (url.searchParams.get("props")?.startsWith("claims") !== true) return response ?? new Response(`unexpected request: ${url.href}`, { status: 500 });
		// The name is recorded under the simplified label, in traditional characters.
		return Response.json({ entities: { Q42: { ...PHYSICIST, labels: { "zh-cn": { value: "愛因斯坦" }, en: { value: "Albert Einstein" } } } } });
	});
	const chinese = await enrichKnowledge({ ...CARD, id: "https://zh.wikipedia.org/x", url: "https://zh.wikipedia.org/x", title: "阿爾伯特·愛因斯坦" }, "zh-CN");
	assert.equal(chinese.title, "爱因斯坦");
	// The whole card went in one request, as paragraphs.
	const conversion = calls.filter((call) => call.url.searchParams.has("text"));
	assert.equal(conversion.length, 1);
	assert.equal(conversion[0]!.url.searchParams.get("variant"), "zh-cn");
	const lines = conversion[0]!.url.searchParams.get("text")!.split("\n\n");
	assert.equal(lines[0], "愛因斯坦");
	assert.ok(lines.includes("理论物理学家"));
	// The fact values go along: place names come from Wikidata too.
	assert.ok(lines.includes("1879年3月14日，Ulm"));
});

test("a parse that does not come back one paragraph per string leaves the card as it was", async (t) => {
	mockFetch(t, (url) => {
		const response = wikimedia(url);
		if (!url.searchParams.has("text")) return response ?? new Response(`unexpected request: ${url.href}`, { status: 500 });
		// The parser took the lines for a list.
		return Response.json({ parse: { title: "API", text: "<ul><li>愛因斯坦</li></ul>" } });
	});
	const chinese = await enrichKnowledge({ ...CARD, id: "https://zh.wikipedia.org/x", url: "https://zh.wikipedia.org/x", title: "阿尔伯特·爱因斯坦" }, "zh-CN");
	assert.equal(chinese.title, "阿尔伯特·爱因斯坦");
	assert.equal(chinese.subtitle, "理论物理学家");
});
