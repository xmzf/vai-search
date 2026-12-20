import { useState } from "preact/hooks";
import { Icon } from "./Icon.tsx";
import { imageUrl } from "../format.ts";
import { useT } from "../prefs.ts";
import type { RankedItem } from "../../src/search/rank.ts";
import { hostOf } from "../../src/search/text.ts";

interface Props {
	items: RankedItem[];
	/** A single row that scrolls sideways, as the "all" tab shows a few pictures. */
	compact?: boolean;
	limit?: number;
}

/**
 * Pictures in columns of their own height. A picture whose host will not
 * serve it is quietly left out, so one broken image never leaves a hole.
 */
export function ImageGrid({ items, compact = false, limit = Number.POSITIVE_INFINITY }: Props) {
	const t = useT();
	const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());

	return (
		<ul class={compact ? "image-strip" : "image-grid"}>
			{items.slice(0, limit).flatMap((item) => {
				const src = item.thumbnail ?? item.media;
				if (!src || broken.has(item.id)) return [];
				return [
					<li class="image-tile" key={item.id}>
						<a class="image-open" href={item.url} target="_blank" rel="noopener noreferrer" aria-label={item.title}>
							<img
								src={imageUrl(src)}
								alt={item.title}
								loading="lazy"
								decoding="async"
								referrerpolicy="no-referrer"
								style={item.width && item.height ? { aspectRatio: `${item.width} / ${item.height}` } : undefined}
								onError={() =>
									setBroken((previous) => new Set(previous).add(item.id))
								}
							/>
						</a>
						<div class="image-caption">
							<span class="image-title">{item.title}</span>
							<span class="image-host">{hostOf(item.url)}</span>
						</div>
						{item.media && (
							<a class="image-original" href={item.media} target="_blank" rel="noopener noreferrer" aria-label={t("result.openOriginal")} title={t("result.openOriginal")}>
								<Icon name="open_in_new" size={16} />
							</a>
						)}
					</li>,
				];
			})}
		</ul>
	);
}
