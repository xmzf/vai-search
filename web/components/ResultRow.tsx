import { useState } from "preact/hooks";
import { Icon } from "./Icon.tsx";
import type { IconName } from "../icons.ts";
import { crumbs, compact, formatAge, imageUrl, initial } from "../format.ts";
import type { Lang, MessageKey } from "../i18n.ts";
import { prefs, useT } from "../prefs.ts";
import { follow } from "../router.ts";
import { useStore } from "../store.ts";
import type { RankedItem } from "../../src/search/rank.ts";
import { hostOf } from "../../src/search/text.ts";
import type { SiteGroup } from "../search/sitelinks.ts";

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** The facts worth a line under a result, by what its engine knew about it. */
function facts(item: RankedItem, lang: Lang, t: Translate): [IconName | null, string][] {
	const meta = item.meta ?? {};
	const out: [IconName | null, string][] = [];
	// Authors, maintainers and question askers come first; they say who made the thing.
	if (item.author) out.push([null, item.author]);
	if (typeof meta.stars === "number") out.push(["star", t("result.stars", { n: compact(meta.stars, lang) })]);
	if (typeof meta.votes === "number") out.push(["north_east", t("result.points", { n: compact(meta.votes, lang) })]);
	if (typeof meta.points === "number") out.push(["north_east", t("result.points", { n: compact(meta.points, lang) })]);
	if (typeof meta.comments === "number") out.push(["forum", t("result.comments", { n: compact(meta.comments, lang) })]);
	if (typeof meta.downloads === "number") out.push([null, t("result.downloads", { n: compact(meta.downloads, lang) })]);
	if (typeof meta.views === "number") out.push([null, t("result.views", { n: compact(meta.views, lang) })]);
	if (typeof meta.language === "string" && meta.language !== "") out.push(["code", meta.language]);
	if (typeof meta.journal === "string" && meta.journal !== "") out.push(["school", meta.journal]);
	if (typeof meta.year === "string" && meta.year !== "") out.push(["calendar_month", meta.year]);
	if (typeof meta.version === "string" && meta.version !== "") out.push([null, t("result.version", { v: meta.version })]);
	if (typeof meta.license === "string" && meta.license !== "") out.push(["shield", meta.license]);
	if (typeof meta.tags === "string" && meta.tags !== "") out.push([null, meta.tags]);
	if (typeof meta.updated === "string" && meta.updated !== "") out.push(["history", t("result.updated", { date: meta.updated })]);
	return out.slice(0, 6);
}

/** A site's icon, or its first letter when it has none. */
function Favicon({ item, site }: { item: RankedItem; site: string }) {
	const [failed, setFailed] = useState(false);
	const host = hostOf(item.url);
	if (!failed && (item.icon || host)) {
		return (
			<img
				class="favicon"
				src={item.icon ?? `/api/favicon?host=${encodeURIComponent(host)}`}
				alt=""
				width="28"
				height="28"
				loading="lazy"
				decoding="async"
				referrerpolicy="no-referrer"
				onError={() => setFailed(true)}
			/>
		);
	}
	return (
		<span class="favicon favicon-letter" aria-hidden="true">
			{initial(site)}
		</span>
	);
}

/** One result: the site, the title, what the page is about, and a few facts. */
export function ResultRow({ item, sitelinks, siteMore }: { item: RankedItem; sitelinks?: SiteGroup; siteMore?: string }) {
	const t = useT();
	const lang = useStore(prefs, (state) => state.lang);
	// The engine's own name for the site when it gave one ("Cloudflare Developer Docs"), else the host.
	const site = item.publisher || hostOf(item.url) || item.url;
	const age = formatAge(item, lang);
	// A paper's date line already carries its year; the bare year chip would only repeat it.
	const details = facts(item, lang, t).filter(([icon, text]) => !(age && icon === "calendar_month" && /^\d{4}$/.test(text)));
	const [imageFailed, setImageFailed] = useState(false);
	// A still beside the text suits a story or an article page; pictures and videos have their own cards.
	const thumbnail = !imageFailed && item.kind !== "image" && item.kind !== "video" && item.thumbnail ? imageUrl(item.thumbnail) : undefined;

	return (
		<article class={`result${thumbnail ? " result-with-thumbnail" : ""}`}>
			<a class="result-anchor" href={item.url} target="_blank" rel="noopener noreferrer">
				<div class="result-site">
					<Favicon item={item} site={site} />
					<span class="result-site-text">
						<span class="result-site-name">{site}</span>
						<span class="result-crumbs">{crumbs(item.url)}</span>
					</span>
				</div>
				<h3 class="result-title">{item.title}</h3>
				{item.snippet && <p class="result-snippet">{item.snippet}</p>}
			</a>
			{thumbnail && (
				<a class="result-thumbnail" href={item.url} target="_blank" rel="noopener noreferrer" tabIndex={-1} aria-hidden="true">
					<img src={thumbnail} onError={() => setImageFailed(true)} alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" />
				</a>
			)}
			{sitelinks && sitelinks.links.length > 0 && (
				<nav class="sitelinks" aria-label={t("result.sitelinks", { site: sitelinks.site })}>
					<ul class="sitelink-list">
						{sitelinks.links.map((link) => (
							<li class="sitelink" key={link.url}>
								<a href={link.url} target="_blank" rel="noopener noreferrer">
									<span class="sitelink-title">{link.title}</span>
									<span class="sitelink-snippet">{link.snippet}</span>
									<Icon name="chevron_right" size={20} />
								</a>
							</li>
						))}
					</ul>
					{siteMore && (
						<a {...follow(siteMore)} class="text-button sitelink-more">
							{t("result.siteMore", { site: sitelinks.site })}
						</a>
					)}
				</nav>
			)}
			{(age || details.length > 0) && (
				<ul class="result-facts">
					{age && (
						<li class="result-fact result-age">
							<span>{age}</span>
						</li>
					)}
					{details.map(([icon, text]) => (
						<li class="result-fact" key={text}>
							{icon && <Icon name={icon} size={16} />}
							<span>{text}</span>
						</li>
					))}
				</ul>
			)}
		</article>
	);
}
