import { Icon } from "./Icon.tsx";
import { ImageGrid } from "./ImageGrid.tsx";
import { VideoCards } from "./VideoCards.tsx";
import { useT } from "../prefs.ts";
import { follow, searchHref, type SearchParams } from "../router.ts";
import type { RankedItem } from "../../src/search/rank.ts";

interface Props {
	params: SearchParams;
	/** Shown once there are enough to make a patch of pictures. */
	images: RankedItem[];
	videos: RankedItem[];
}

const PACK = 6;
const CLIPS = 3;

/** Pictures and videos beside the results when no subject claims that space. */
export function RailModules({ params, images, videos }: Props) {
	const t = useT();
	const pack = images.length >= 3 ? images.slice(0, PACK) : [];
	const clips = videos.slice(0, CLIPS);
	if (pack.length === 0 && clips.length === 0) return null;

	const head = (title: string, vertical: "images" | "videos") => (
		<header class="section-head">
			<h2 class="section-title">{title}</h2>
			<a {...follow(searchHref({ ...params, vertical, page: 1, sources: [] }))} class="text-button">
				{t("results.more")}
				<Icon name="chevron_right" size={18} />
			</a>
		</header>
	);

	return (
		<aside class="rail" aria-label={t("rail.title")}>
			{pack.length > 0 && (
				<section class="rail-module" aria-label={t("section.images")}>
					{head(t("section.images"), "images")}
					<ImageGrid items={pack} pack />
				</section>
			)}
			{clips.length > 0 && (
				<section class="rail-module" aria-label={t("section.videos")}>
					{head(t("section.videos"), "videos")}
					{/* In a rail one column wide the cards simply stack. */}
					<VideoCards items={clips} />
				</section>
			)}
		</aside>
	);
}
