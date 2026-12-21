import { Icon } from "./Icon.tsx";
import { imageUrl } from "../format.ts";
import { useT } from "../prefs.ts";
import type { Infobox } from "../../src/search/searxng.ts";
import { truncate } from "../../src/search/text.ts";

/** What a knowledge engine knows about the thing that was asked about. */
export function KnowledgePanel({ box }: { box: Infobox }) {
	const t = useT();
	return (
		<aside class="knowledge" aria-label={t("knowledge.title")}>
			<div class="knowledge-head">
				<h2 class="knowledge-title">{box.title}</h2>
				{box.thumbnail && (
					<img
						class="knowledge-image"
						src={imageUrl(box.thumbnail)}
						alt=""
						loading="lazy"
						decoding="async"
						referrerpolicy="no-referrer"
						onError={(event) => { event.currentTarget.hidden = true; }}
					/>
				)}
			</div>
			{box.content && <p class="knowledge-text">{truncate(box.content, 520)}</p>}
			{box.attributes && box.attributes.length > 0 && (
				<dl class="knowledge-facts">
					{box.attributes.slice(0, 8).map((attribute) => (
						<div class="knowledge-fact" key={`${attribute.label}=${attribute.value}`}>
							<dt>{attribute.label}</dt>
							<dd>{attribute.value}</dd>
						</div>
					))}
				</dl>
			)}
			{box.url && (
				<a class="text-button" href={box.url} target="_blank" rel="noopener noreferrer">
					{t("knowledge.source")}
					<Icon name="open_in_new" size={16} />
				</a>
			)}
		</aside>
	);
}
