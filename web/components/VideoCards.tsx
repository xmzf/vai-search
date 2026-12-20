import { useState } from "preact/hooks";
import { Icon } from "./Icon.tsx";
import { compact, duration, imageUrl } from "../format.ts";
import { prefs, useT } from "../prefs.ts";
import { useStore } from "../store.ts";
import type { RankedItem } from "../../src/search/rank.ts";
import { hostOf } from "../../src/search/text.ts";

/** Videos as cards: the still, its length, the title, and who published it. */
export function VideoCards({ items, limit = Number.POSITIVE_INFINITY }: { items: RankedItem[]; limit?: number }) {
	const t = useT();
	const lang = useStore(prefs, (state) => state.lang);
	const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());

	return (
		<ul class="video-grid">
			{items.slice(0, limit).map((item) => {
				const views = typeof item.meta?.views === "number" ? compact(item.meta.views, lang) : null;
				const byline = [item.author ?? item.publisher ?? hostOf(item.url), views ? t("result.views", { n: views }) : null]
					.filter((part): part is string => part !== null && part !== "")
					.join(" · ");
				return (
					<li class="video-card" key={item.id}>
						<a class="video-link" href={item.url} target="_blank" rel="noopener noreferrer">
							<div class="video-thumb">
								{item.thumbnail && !broken.has(item.id) ? (
									<img
										src={imageUrl(item.thumbnail)}
										alt=""
										loading="lazy"
										decoding="async"
										referrerpolicy="no-referrer"
										onError={() =>
											setBroken((previous) => new Set(previous).add(item.id))
										}
									/>
								) : (
									<div class="video-placeholder">
										<Icon name="movie" size={32} />
									</div>
								)}
								{duration(item.duration) && <span class="video-duration">{duration(item.duration)}</span>}
							</div>
							<h3 class="video-title">{item.title}</h3>
							{byline && <p class="video-byline">{byline}</p>}
						</a>
					</li>
				);
			})}
		</ul>
	);
}
