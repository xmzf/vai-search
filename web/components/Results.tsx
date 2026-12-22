import { Fragment } from "preact";
import { MAX_PAGE } from "../../src/api/search-protocol.ts";
import { useMemo, useState } from "preact/hooks";
import { Icon } from "./Icon.tsx";
import { AccountMenu } from "./AccountMenu.tsx";
import { AiOverview } from "./AiOverview.tsx";
import { AiPage } from "./AiPage.tsx";
import { FilterBar } from "./FilterBar.tsx";
import { Footer } from "./Footer.tsx";
import { ImageGrid } from "./ImageGrid.tsx";
import { KnowledgePanel } from "./KnowledgePanel.tsx";
import { ResultRow } from "./ResultRow.tsx";
import { SearchBox } from "./SearchBox.tsx";
import { SettingsMenu } from "./SettingsMenu.tsx";
import { VideoCards } from "./VideoCards.tsx";
import { Wordmark } from "./Wordmark.tsx";
import { sourceLabel, seconds } from "../format.ts";
import type { MessageKey } from "../i18n.ts";
import { prefs, useT } from "../prefs.ts";
import { useStore } from "../store.ts";
import { follow, searchHref, type SearchParams } from "../router.ts";
import { visible, type LaneState } from "../search/session.ts";
import { useSearch } from "../search/use-search.ts";
import type { SourceId } from "../../src/search/sources.ts";

/** Rows before the picture strip on the "all" tab, and how much of each kind that tab shows. */
const STRIP_AFTER = 3;
const HEADLINES_IN_ALL = 3;
const VIDEOS_IN_ALL = 4;

const SILENT: Record<string, MessageKey> = {
	blocked: "lane.silent.blocked",
	timeout: "lane.silent.timeout",
	unavailable: "lane.silent.unavailable",
};

/** The results of one search, as they stream in. */
export function Results({ params }: { params: SearchParams }) {
	// The AI tab has its own page layout: a written answer with a sources panel.
	if (params.vertical === "ai") return <AiPage params={params} />;
	return <ResultsPage params={params} />;
}

function ResultsPage({ params }: { params: SearchParams }) {
	const [attempt, setAttempt] = useState(0);
	const state = useSearch(params, attempt);
	const t = useT();
	const lang = useStore(prefs, (preferences) => preferences.lang);
	const [showOffTopic, setShowOffTopic] = useState(false);
	const view = useMemo(() => visible(state), [state]);

	const all = showOffTopic ? [...view.leads, ...view.offTopic] : view.leads;
	const news = all.filter((item) => item.kind === "news");
	const images = all.filter((item) => item.kind === "image");
	const videos = all.filter((item) => item.kind === "video");
	const mixed = params.vertical === "all";
	// On the "all" tab the newest reports lead, then the rest by relevance, a few pictures in between and videos at the end.
	const headlines = mixed ? news.slice(0, HEADLINES_IN_ALL) : [];
	const rest = all.filter((item) => item.kind !== "image" && item.kind !== "video" && !headlines.includes(item));
	const firstRows = rest.slice(0, STRIP_AFTER);
	const laterRows = rest.slice(STRIP_AFTER);
	const showStrip = images.length > 0;

	const waiting = state.status === "searching";
	const finished = state.status === "done";
	const lanes = Object.entries(state.lanes) as [SourceId, LaneState | undefined][];
	const answered = lanes.filter(([, lane]) => lane && (lane.status === "done" || lane.status === "found")).length;
	const silent = lanes.filter(([, lane]) => lane?.status === "failed");
	// A knowledge panel can arrive before its source is scored. Never promote an off-topic row.
	const knowledge = mixed || params.vertical === "web"
		? state.infobox.find((box) => !view.offTopic.some((item) => item.url === box.url))
		: undefined;

	const pageHref = (page: number) => searchHref({ ...params, page });
	const more = params.page < MAX_PAGE && (state.more ?? all.length >= 8);

	return (
		<div class="page">
			<header class="topbar">
				<Wordmark />
				<SearchBox size="small" query={params.q} scope={{ vertical: params.vertical, window: params.window, sources: params.sources, safe: params.safe, from: params.from, to: params.to }} />
				<div class="topbar-actions">
					<SettingsMenu />
					<AccountMenu />
				</div>
			</header>
			<FilterBar params={params} state={state} />
			{waiting && (
				<div class="progress" role="progressbar" aria-label={t("status.searching")}>
					<span class="progress-bar" />
				</div>
			)}

			<div class={`results${params.vertical === "images" || params.vertical === "videos" ? " results-wide" : ""}`}>
				<main class="results-main">
					{state.corrections.length > 0 && (
						<p class="corrections">
							<span>{t("results.didYouMean")}</span>
							{state.corrections.map((correction) => (
								<a {...follow(searchHref({ ...params, q: correction, page: 1 }))} class="correction" key={correction}>
									{correction}
								</a>
							))}
						</p>
					)}

					<AiOverview state={state} params={params} />

					{state.failure ? (
						<div class="empty" role="alert">
							<Icon name="error" size={40} />
							<h2 class="empty-title">{t(`status.error.${state.failure.kind}`)}</h2>
							<button type="button" class="button button-filled" onClick={() => setAttempt((count) => count + 1)}>
								<Icon name="refresh" size={18} />
								{t("status.retry")}
							</button>
						</div>
					) : waiting && all.length === 0 ? (
						<div class="skeleton" role="status" aria-live="polite">
							<span class="visually-hidden">{t("status.searching")}</span>
							{Array.from({ length: 5 }, (_, index) => (
								<div class="skeleton-row" aria-hidden="true" key={index}>
									<span class="skeleton-line skeleton-short" />
									<span class="skeleton-line skeleton-title" />
									<span class="skeleton-line" />
									<span class="skeleton-line skeleton-medium" />
								</div>
							))}
						</div>
					) : finished && all.length === 0 ? (
						<div class="empty">
							<Icon name="search" size={40} />
							<h2 class="empty-title">{t("status.empty", { q: params.q })}</h2>
							<p class="empty-text">{t("status.empty.hint")}</p>
						</div>
					) : params.vertical === "images" && images.length > 0 ? (
						<ImageGrid items={images} />
					) : params.vertical === "videos" && videos.length > 0 ? (
						<VideoCards items={videos} />
					) : (
						<Fragment>
							{headlines.length > 0 && (
								<section class="result-section" aria-label={t("section.news")}>
									<header class="section-head">
										<h2 class="section-title">{t("section.news")}</h2>
										<a {...follow(searchHref({ ...params, vertical: "news", page: 1, sources: [] }))} class="text-button">
											{t("results.more")}
											<Icon name="chevron_right" size={18} />
										</a>
									</header>
									{headlines.map((item) => (
										<ResultRow key={item.id} item={item} />
									))}
								</section>
							)}
							<div class="result-list">
								{firstRows.map((item) => (
									<ResultRow key={item.id} item={item} />
								))}
								{showStrip && (
									<section aria-label={t("section.images")}>
										<header class="section-head">
											<h2 class="section-title">{t("section.images")}</h2>
											<a {...follow(searchHref({ ...params, vertical: "images", page: 1, sources: [] }))} class="text-button">
												{t("results.more")}
												<Icon name="chevron_right" size={18} />
											</a>
										</header>
										<ImageGrid items={images} compact limit={6} />
									</section>
								)}
								{laterRows.map((item) => (
									<ResultRow key={item.id} item={item} />
								))}
							</div>
							{videos.length > 0 && (
								<section class="result-section" aria-label={t("section.videos")}>
									<header class="section-head">
										<h2 class="section-title">{t("section.videos")}</h2>
										<a {...follow(searchHref({ ...params, vertical: "videos", page: 1, sources: [] }))} class="text-button">
											{t("results.more")}
											<Icon name="chevron_right" size={18} />
										</a>
									</header>
									<VideoCards items={videos} limit={VIDEOS_IN_ALL} />
								</section>
							)}
						</Fragment>
					)}

					{!showOffTopic && view.offTopic.length > 0 && (
						<button type="button" class="text-button off-topic" onClick={() => setShowOffTopic(true)}>
							<Icon name="keyboard_arrow_down" size={18} />
							{t("status.hidden", { n: view.offTopic.length })}
						</button>
					)}

					{state.suggestions.length > 0 && (
						<section class="related" aria-label={t("results.related")}>
							<h2 class="section-title">{t("results.related")}</h2>
							<ul class="chips">
								{state.suggestions.map((suggestion) => (
									<li key={suggestion}>
										<a {...follow(searchHref({ ...params, q: suggestion, page: 1 }))} class="chip chip-outline">
											<Icon name="search" size={16} />
											<span>{suggestion}</span>
										</a>
									</li>
								))}
							</ul>
						</section>
					)}

					{finished && all.length > 0 && (
						<div class="status">
							<span>{t("status.summary", { n: all.length, s: seconds(state.totalMs), sources: answered })}</span>
							{silent.length > 0 && (
								<ul class="silent">
									{silent.map(([id, lane]) => (
										<li key={id} title={lane?.error?.message}>
											<Icon name="info" size={14} />
											{t(SILENT[lane?.error?.reason ?? ""] ?? "lane.silent", { source: sourceLabel(id, lang) })}
										</li>
									))}
								</ul>
							)}
						</div>
					)}

					{finished && (params.page > 1 || more) && (
						<nav class="pager" aria-label={t("app.name")}>
							{params.page > 1 ? (
								<a {...follow(pageHref(params.page - 1))} class="pager-link" aria-label={t("pager.previous")}>
									<Icon name="arrow_back" size={20} />
									<span>{t("pager.previous")}</span>
								</a>
							) : (
								<span class="pager-spacer" />
							)}
							<ol class="pager-pages">
								{Array.from({ length: params.page + Number(more) }, (_, index) => index + 1)
									.filter((page) => Math.abs(page - params.page) <= 2)
									.map((page) => (
										<li key={page}>
											<a
												{...follow(pageHref(page))}
												class={`pager-page${page === params.page ? " is-current" : ""}`}
												aria-current={page === params.page ? "page" : undefined}
												aria-label={t("pager.page", { n: page })}
											>
												{page}
											</a>
										</li>
									))}
							</ol>
							{more ? (
								<a {...follow(pageHref(params.page + 1))} class="pager-link" aria-label={t("pager.next")}>
									<span>{t("pager.next")}</span>
									<Icon name="chevron_right" size={20} />
								</a>
							) : (
								<span class="pager-spacer" />
							)}
						</nav>
					)}
				</main>
				{knowledge && <KnowledgePanel box={knowledge} />}
			</div>
			<Footer />
		</div>
	);
}
