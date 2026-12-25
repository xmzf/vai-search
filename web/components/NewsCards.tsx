import { useState } from "preact/hooks";
import { Icon } from "./Icon.tsx";
import { formatAge, imageUrl } from "../format.ts";
import { prefs, useT } from "../prefs.ts";
import { useStore } from "../store.ts";
import type { RankedItem } from "../../src/search/rank.ts";
import { hostOf } from "../../src/search/text.ts";

/**
 * The newest reports as cards a finger can swipe through: the picture, who
 * reported it and when. Used where most of them brought a picture; the rest
 * of the time reports stay ordinary rows.
 */
export function NewsCards({ items }: { items: RankedItem[] }) {
	const t = useT();
	const lang = useStore(prefs, (state) => state.lang);
	const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());

	return (
		<ul class="news-rail">
			{items.map((item) => {
				const site = item.publisher || hostOf(item.url) || item.url;
				const age = formatAge(item, lang);
				const thumbnail = item.thumbnail && !broken.has(item.id) ? imageUrl(item.thumbnail) : undefined;
				return (
					<li class="news-card" key={item.id}>
						<a class="news-link" href={item.url} target="_blank" rel="noopener noreferrer">
							{thumbnail && (
								<div class="news-thumb">
									<img
										src={thumbnail}
										alt=""
										loading="lazy"
										decoding="async"
										referrerpolicy="no-referrer"
										onError={() =>
											setBroken((previous) => new Set(previous).add(item.id))
										}
									/>
								</div>
							)}
							<p class="news-meta">
								<span>{site}</span>
								{age && <span>{age}</span>}
							</p>
							<h3 class="news-title">{item.title}</h3>
						</a>
					</li>
				);
			})}
		</ul>
	);
}
