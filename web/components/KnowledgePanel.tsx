import { useState } from "preact/hooks";
import { Icon } from "./Icon.tsx";
import { CardText, FactTable, RelatedCards } from "./KnowledgeParts.tsx";
import { imageUrl } from "../format.ts";
import { useT } from "../prefs.ts";
import type { Infobox } from "../../src/search/searxng.ts";

/**
 * The story of what was asked about, beside the results. When the header
 * above the results already shows the name and pictures (`brief` is false)
 * this holds the rest: the article's opening, the facts that are not yet
 * cards (`shown` of them are), and what to look up next. A thin subject gets
 * the whole card here instead.
 */
export function KnowledgePanel({ box, brief = false, shown = 0 }: { box: Infobox; brief?: boolean; shown?: number }) {
	const t = useT();
	const [failed, setFailed] = useState(false);
	const facts = box.attributes ?? [];

	return (
		<aside class={`knowledge${brief ? " knowledge-brief" : ""}`} aria-label={t("knowledge.title")}>
			{brief ? (
				<div class="knowledge-head">
					<div class="knowledge-names">
						<h2 class="knowledge-title">{box.title}</h2>
						{box.subtitle && <p class="knowledge-subtitle">{box.subtitle}</p>}
					</div>
					{box.thumbnail && !failed && (
						<img
							class="knowledge-image"
							src={imageUrl(box.thumbnail)}
							alt=""
							loading="lazy"
							decoding="async"
							referrerpolicy="no-referrer"
							onError={() => setFailed(true)}
						/>
					)}
				</div>
			) : (
				<h2 class="knowledge-heading">{t("knowledge.about")}</h2>
			)}
			<CardText box={box} max={brief ? 520 : 1100} lines={brief ? undefined : 8} />
			<FactTable facts={facts.slice(shown)} />
			{!brief && box.related && (
				<section class="knowledge-related">
					<h3 class="section-title">{t("knowledge.related")}</h3>
					<RelatedCards items={box.related} />
				</section>
			)}
			{brief && box.url && !box.content && (
				<a class="text-button" href={box.url} target="_blank" rel="noopener noreferrer">
					{t("knowledge.source")}
					<Icon name="open_in_new" size={16} />
				</a>
			)}
		</aside>
	);
}
