import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon } from "./Icon.tsx";
import { imageUrl } from "../format.ts";
import { useT } from "../prefs.ts";
import type { RankedItem } from "../../src/search/rank.ts";
import { hostOf } from "../../src/search/text.ts";

interface Props {
	items: RankedItem[];
	/** A single row that scrolls sideways, as the "all" tab shows a few pictures. */
	compact?: boolean;
	/** Square tiles in a fixed grid, for the narrow rail beside the results. */
	pack?: boolean;
	limit?: number;
}

/** Keep the preview on the same result as more images stream into the grid. */
export function ImageGrid({ items, compact = false, pack = false, limit = Number.POSITIVE_INFINITY }: Props) {
	const t = useT();
	const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
	const [selected, setSelected] = useState<string>();
	const visible = items.filter((item) => (item.thumbnail || item.media) && !broken.has(item.id)).slice(0, limit);
	const index = visible.findIndex((item) => item.id === selected);
	const current = visible[index];

	if (!visible.length) return <p class="empty-text">{t("result.imageFailed")}</p>;

	return (
		<>
			<ul class={pack ? "image-pack" : compact ? "image-strip" : "image-grid"}>
				{visible.map((item) => (
					<li class="image-tile" key={item.id}>
						<a
							class="image-open"
							href={item.url}
							target="_blank"
							rel="noopener noreferrer"
							aria-label={item.title}
							aria-haspopup="dialog"
							onClick={(event) => {
								if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
								event.preventDefault();
								setSelected(item.id);
							}}
						>
							<img
								src={imageUrl(item.thumbnail || item.media!)}
								alt={item.title}
								loading="lazy"
								decoding="async"
								referrerpolicy="no-referrer"
								style={item.width && item.height ? { aspectRatio: `${item.width} / ${item.height}` } : undefined}
								onError={() => setBroken((previous) => new Set(previous).add(item.id))}
							/>
						</a>
						<a class="image-caption" href={item.url} target="_blank" rel="noopener noreferrer">
							<span class="image-title">{item.title}</span>
							<span class="image-host">{hostOf(item.url)}</span>
						</a>
						{item.media && (
							<a class="image-original" href={item.media} target="_blank" rel="noopener noreferrer" aria-label={t("result.openOriginal")} title={t("result.openOriginal")}>
								<Icon name="open_in_new" size={16} />
							</a>
						)}
					</li>
				))}
			</ul>
			{current && (
				<ImagePreview
					item={current}
					onClose={() => setSelected(undefined)}
					onStep={visible.length > 1 ? (step) => setSelected(visible[(index + step + visible.length) % visible.length]!.id) : undefined}
				/>
			)}
		</>
	);
}

/** What the picture viewer needs: the page it belongs to, and the picture itself. */
export interface PreviewItem {
	url: string;
	title: string;
	thumbnail?: string | null;
	/** The full-size file when there is one; the viewer falls back to the thumbnail. */
	media?: string | null;
}

interface PreviewProps {
	item: PreviewItem;
	onClose: () => void;
	onStep?: (step: number) => void;
}

/** A picture on its own, over everything else, with the way back to its page. */
export function ImagePreview({ item, onClose, onStep }: PreviewProps) {
	const dialog = useRef<HTMLDialogElement>(null);
	const t = useT();
	useLayoutEffect(() => {
		dialog.current?.showModal();
	}, []);

	return (
		<dialog
			ref={dialog}
			class="image-preview"
			aria-label={item.title}
			onClose={onClose}
			onKeyDown={(event) => {
				if (event.key === "ArrowLeft") onStep?.(-1);
				if (event.key === "ArrowRight") onStep?.(1);
			}}
			onClick={(event) => {
				if (event.target === event.currentTarget) dialog.current?.close();
			}}
		>
			<div class="preview-content">
				<header>
					<a href={item.url} target="_blank" rel="noopener noreferrer">{hostOf(item.url)}</a>
					{onStep && (
						<>
							<button type="button" class="icon-button" aria-label={t("image.previous")} onClick={() => onStep(-1)}>
								<Icon name="arrow_back" />
							</button>
							<button type="button" class="icon-button" aria-label={t("image.next")} onClick={() => onStep(1)}>
								<Icon name="arrow_forward" />
							</button>
						</>
					)}
					<button type="button" class="icon-button" aria-label={t("image.close")} onClick={() => dialog.current?.close()}>
						<Icon name="close" />
					</button>
				</header>
					<img
						key={item.media || item.thumbnail || item.url}
						src={imageUrl(item.media || item.thumbnail!)}
					alt={item.title}
					referrerpolicy="no-referrer"
					onError={(event) => {
						if (item.thumbnail && item.media) {
							const fallback = imageUrl(item.thumbnail);
							if (event.currentTarget.getAttribute("src") !== fallback) event.currentTarget.src = fallback;
						}
					}}
				/>
				<footer aria-live="polite">
					<a class="preview-title" href={item.url} target="_blank" rel="noopener noreferrer">{item.title}</a>
					<div class="preview-actions">
						{item.media && (
							<a class="text-button" href={item.media} target="_blank" rel="noopener noreferrer">{t("result.openOriginal")}</a>
						)}
						<a class="button button-filled" href={item.url} target="_blank" rel="noopener noreferrer">
							{t("result.openPage")}
							<Icon name="open_in_new" size={18} />
						</a>
					</div>
				</footer>
			</div>
		</dialog>
	);
}
