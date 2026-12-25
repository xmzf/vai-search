import { useState } from "preact/hooks";
import { Icon } from "./Icon.tsx";
import { ImagePreview } from "./ImageGrid.tsx";
import { CardText, FactTable, RelatedCards } from "./KnowledgeParts.tsx";
import { imageUrl } from "../format.ts";
import { useT } from "../prefs.ts";
import { truncate } from "../../src/search/text.ts";
import type { Infobox } from "../../src/search/searxng.ts";

/** Pictures on a card: one large, then the article's next ones around it. */
const PICTURES = 5;
/** The cards beside the pictures; the table further down lists the rest. */
const CARDS = 4;

/** The same picture larger: Wikimedia writes the size into its address. */
function larger(src: string): string {
	return /\/(4\d\d|5\d\d|800|960)px-/.test(src) ? src.replace(/\/\d+px-/, "/1280px-") : src;
}

/** A Chinese date is written with its place after it; the two read better on lines of their own. */
function factLines(value: string): string[] {
	const lines = /^\d/.test(value) ? value.split("，") : [value];
	return lines.length <= 3 ? lines : [value];
}

/**
 * What a search is about, above its results: the name, what it is, pictures
 * and the facts that identify it. Wide screens keep the story in the panel
 * beside the results; narrow ones unfold it from here.
 */
export function EntityHeader({ box }: { box: Infobox }) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const [selected, setSelected] = useState<number>();
	const pictures = (box.images ?? []).filter((image) => image.src).slice(0, PICTURES);
	const facts = box.attributes ?? [];
	const story = Boolean(box.content) || facts.length > CARDS || Boolean(box.related?.length);
	const current = selected === undefined ? undefined : pictures[selected];

	return (
		<section class="entity" aria-label={box.title}>
			<div class="entity-intro">
				<h2 class="entity-title">{box.title}</h2>
				{box.subtitle && <p class="entity-subtitle">{box.subtitle}</p>}
				{pictures.length > 0 && (
					<ul class="mosaic" data-count={pictures.length}>
						{pictures.map((picture, index) => (
							<li class="mosaic-tile" key={picture.src}>
								<a
									class="mosaic-open"
									href={larger(picture.src)}
									target="_blank"
									rel="noopener noreferrer"
									aria-label={t("knowledge.picture", { n: index + 1 })}
									aria-haspopup="dialog"
									onClick={(event) => {
										if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
										event.preventDefault();
										setSelected(index);
									}}
								>
									<img
										src={imageUrl(picture.src)}
										alt=""
										loading={index === 0 ? "eager" : "lazy"}
										decoding="async"
										referrerpolicy="no-referrer"
										width={picture.width}
										height={picture.height}
									/>
								</a>
							</li>
						))}
					</ul>
				)}
			</div>
			{facts.length > 0 ? (
				<ul class="entity-facts">
					{facts.slice(0, CARDS).map((fact) => (
						<li class="entity-fact" key={fact.label}>
							<span class="entity-fact-label">{fact.label}</span>
								<span class="entity-fact-value">
									{fact.url ? (
										<a href={fact.url} target="_blank" rel="noopener noreferrer">
											{fact.value}
										</a>
									) : (
										factLines(fact.value).map((line) => <span key={line}>{line}</span>)
									)}
								</span>
						</li>
					))}
				</ul>
			) : (
				box.content && <p class="entity-text">{truncate(box.content, 420)}</p>
			)}
			{story && (
				<div class="entity-story">
					<button type="button" class="text-button entity-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
						<Icon name="keyboard_arrow_down" size={18} />
						{open ? t("ai.collapse") : t("knowledge.more")}
					</button>
					<div class="entity-details" hidden={!open}>
						<CardText box={box} />
						<FactTable facts={facts} />
						{box.related && (
							<section class="knowledge-related">
								<h3 class="section-title">{t("knowledge.related")}</h3>
								<RelatedCards items={box.related} />
							</section>
						)}
					</div>
				</div>
			)}
			{current && (
				<ImagePreview
					item={{ url: box.url ?? current.src, title: `${box.title} · ${selected! + 1}`, thumbnail: current.src, media: larger(current.src) }}
					onClose={() => setSelected(undefined)}
					onStep={pictures.length > 1 ? (step) => setSelected((selected! + step + pictures.length) % pictures.length) : undefined}
				/>
			)}
		</section>
	);
}
