/** The parts a knowledge card is built from, shared by the header and the panel beside the results. */
import { useState } from "preact/hooks";
import { Icon } from "./Icon.tsx";
import { imageUrl } from "../format.ts";
import { useT } from "../prefs.ts";
import { follow, searchHref } from "../router.ts";
import { hostOf, truncate } from "../../src/search/text.ts";
import type { Infobox, InfoboxRelated } from "../../src/search/searxng.ts";

/** The facts shown as cards beside the pictures; the tables further down list the rest. */
export const CARDED = 4;

/** Who wrote the card, as a reader would name the site. */
function sourceName(url: string, name: (key: "knowledge.wikipedia") => string): string {
	return /wikipedia\.org$/i.test(hostOf(url)) ? name("knowledge.wikipedia") : hostOf(url) || url;
}

/** The opening of the article and where it comes from; `lines` folds a long opening behind a "show more". */
export function CardText({ box, max = 900, lines }: { box: Infobox; max?: number; lines?: number }) {
	const t = useT();
	const [expanded, setExpanded] = useState(false);
	if (!box.content) return null;
	const folded = Boolean(lines) && !expanded;
	return (
		<>
			<p class={`knowledge-text${folded ? " is-clamped" : ""}`} style={folded ? { "--clamp": String(lines) } : undefined}>
				{truncate(box.content, max)}
			</p>
			{lines && box.content.length > 150 && (
				<button type="button" class="text-button knowledge-expand" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
					<Icon name="keyboard_arrow_down" size={18} />
					{expanded ? t("ai.collapse") : t("ai.expand")}
				</button>
			)}
			{box.url && (
				<a class="knowledge-source" href={box.url} target="_blank" rel="noopener noreferrer">
					{t("knowledge.from", { name: sourceName(box.url, t) })}
					<Icon name="open_in_new" size={14} />
				</a>
			)}
		</>
	);
}

/** The facts as a table: what is known, each with its name. */
export function FactTable({ facts }: { facts: NonNullable<Infobox["attributes"]> }) {
	if (facts.length === 0) return null;
	return (
		<dl class="fact-table">
			{facts.map((fact) => (
				<div class="fact-row" key={fact.label}>
					<dt>{fact.label}</dt>
					<dd>
						{fact.url ? (
							<a href={fact.url} target="_blank" rel="noopener noreferrer">
								{fact.value}
							</a>
						) : (
							fact.value
						)}
					</dd>
				</div>
			))}
		</dl>
	);
}

/** Other things to look up next. Each one is a search of its own, so it opens inside the site. */
export function RelatedCards({ items }: { items: InfoboxRelated[] }) {
	const t = useT();
	if (items.length === 0) return null;
	return (
		<ul class="related-cards" aria-label={t("knowledge.related")}>
			{items.map((item) => (
				<li key={item.title}>
					<a {...follow(searchHref({ q: item.title }))} class="related-card" title={item.description ?? item.title}>
						{item.thumbnail && (
							<img
								class="related-thumb"
								src={imageUrl(item.thumbnail)}
								alt=""
								width="64"
								height="64"
								loading="lazy"
								decoding="async"
								referrerpolicy="no-referrer"
								onError={(event) => {
									event.currentTarget.hidden = true;
								}}
							/>
						)}
						<span class="related-name">{item.title}</span>
					</a>
				</li>
			))}
		</ul>
	);
}
