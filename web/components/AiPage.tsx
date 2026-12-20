import { useMemo, useState } from "preact/hooks";
import { AiFavicon, AiSourceChip, AiText } from "./AiParts.tsx";
import { FilterBar } from "./FilterBar.tsx";
import { Footer } from "./Footer.tsx";
import { Icon } from "./Icon.tsx";
import { SearchBox } from "./SearchBox.tsx";
import { SettingsMenu } from "./SettingsMenu.tsx";
import { Wordmark } from "./Wordmark.tsx";
import { crumbs } from "../format.ts";
import { useT } from "../prefs.ts";
import { follow, searchHref, type SearchParams } from "../router.ts";
import { useSearch } from "../search/use-search.ts";
import type { LaneState } from "../search/session.ts";
import type { AiSource } from "../../src/ai/answer.ts";

/**
 * The AI tab: the request as a chat bubble, the model's structured answer
 * with inline citations and source chips, and a "Sources" panel beside it.
 * Tabs stay above so switching to 全部 is one click away.
 */
export function AiPage({ params }: { params: SearchParams }) {
	const [attempt, setAttempt] = useState(0);
	const state = useSearch(params, attempt);
	const t = useT();
	const answer = state.ai?.mode === "full" ? state.ai.answer : undefined;
	const waiting = state.status === "searching";
	const lanes = Object.values(state.lanes).filter((lane): lane is LaneState => Boolean(lane));
	const total = lanes.length;
	const done = lanes.filter((lane) => lane.status === "done" || lane.status === "found" || lane.status === "failed").length;
	const resultsHref = searchHref({ q: params.q, vertical: "all", window: params.window });
	const byNumber = useMemo(() => new Map((answer?.sources ?? []).map((source) => [source.n, source])), [answer]);
	const failed = !answer && !state.failure && (state.ai?.reason === "failed" || (state.ended && !state.ai));
	const insufficient = !answer && state.ai?.reason === "insufficient";

	return (
		<div class="page">
			<header class="topbar">
				<Wordmark />
				<SearchBox size="small" query={params.q} scope={{ vertical: params.vertical, window: params.window, sources: params.sources }} />
				<SettingsMenu />
			</header>
			<FilterBar params={params} state={state} />
			{waiting && (
				<div class="progress" role="progressbar" aria-label={t("status.searching")}>
					<span class="progress-bar" />
				</div>
			)}

			<div class="results results-ai">
				<main class="results-main">
					{state.failure ? (
						<div class="empty" role="alert">
							<Icon name="error" size={40} />
							<h2 class="empty-title">{t(state.failure.kind === "rate" ? "status.error.rate" : state.failure.kind === "server" ? "status.error.server" : "status.error.network")}</h2>
							<button type="button" class="button button-filled" onClick={() => setAttempt((count) => count + 1)}>
								<Icon name="refresh" size={18} />
								{t("status.retry")}
							</button>
						</div>
					) : (
						<>
							<div class="ai-question">
								<p class="ai-question-bubble">{params.q}</p>
							</div>
							{answer ? (
								<article class="ai-answer" aria-live="polite">
									{answer.heading && <h1 class="ai-answer-heading">{answer.heading}</h1>}
									<p class="ai-answer-summary">
										<AiText text={answer.summary} sources={answer.sources} />
									</p>
									{answer.sections.map((section, index) => (
										<section class="ai-section" key={index}>
											<h2 class="ai-section-title">{section.heading}</h2>
											<ul class="ai-points">
												{section.bullets.map((bullet, bulletIndex) => (
													<li class="ai-point" key={bulletIndex}>
														<p class="ai-point-text">
															<AiText text={bullet.text} sources={answer.sources} />
														</p>
														{bullet.cites.length > 0 && (
															<div class="ai-point-cites">
																{bullet.cites
																	.map((n) => byNumber.get(n))
																	.filter((source): source is AiSource => Boolean(source))
																	.slice(0, 3)
																	.map((source) => (
																		<AiSourceChip key={source.n} source={source} />
																	))}
															</div>
														)}
													</li>
												))}
											</ul>
										</section>
									))}
									<p class="ai-disclaimer">{t("ai.disclaimer")}</p>
								</article>
							) : insufficient ? (
								<div class="empty" role="status">
									<Icon name="brightness_auto" size={40} />
									<h2 class="empty-title">{t("ai.insufficient")}</h2>
									<p class="empty-text">{t("ai.insufficient.hint")}</p>
									<a {...follow(resultsHref)} class="button button-filled">
										{t("ai.viewResults")}
									</a>
								</div>
							) : failed ? (
								<div class="empty" role="alert">
									<Icon name="error" size={40} />
									<h2 class="empty-title">{t("ai.failed")}</h2>
									<p class="empty-text">{t("ai.failed.hint")}</p>
									<div class="ai-empty-actions">
										<button type="button" class="button button-filled" onClick={() => setAttempt((count) => count + 1)}>
											<Icon name="refresh" size={18} />
											{t("status.retry")}
										</button>
										<a {...follow(resultsHref)} class="text-button">
											{t("ai.viewResults")}
										</a>
									</div>
								</div>
							) : (
								<div class="ai-loading" role="status" aria-live="polite">
									<span class="ai-loading-icon">
										<Icon name="brightness_auto" size={26} />
									</span>
									<div class="ai-loading-copy">
										<p class="ai-loading-title">{t("ai.thinking")}</p>
										{total > 0 && <p class="ai-loading-note">{t("ai.thinking.progress", { done, total })}</p>}
									</div>
								</div>
							)}
						</>
					)}
				</main>
				{answer && answer.sources.length > 0 && (
					<aside class="ai-citations" aria-label={t("ai.citations")}>
						<h2 class="ai-citations-title">{t("ai.citations")}</h2>
						<ol class="ai-citations-list">
							{answer.sources.map((source) => (
								<li key={source.n}>
									<a class="ai-citation" href={source.url} target="_blank" rel="noopener noreferrer">
										<span class="ai-citation-site">
											<AiFavicon source={source} />
											<span class="ai-citation-number">{source.n}</span>
											<span class="ai-citation-site-name">{source.site}</span>
										</span>
										<span class="ai-citation-title">{source.title}</span>
										<span class="ai-citation-url">{crumbs(source.url, 1)}</span>
									</a>
								</li>
							))}
						</ol>
					</aside>
				)}
			</div>
			<Footer />
		</div>
	);
}
