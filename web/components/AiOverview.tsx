import { useEffect, useRef, useState } from "preact/hooks";
import { AiIcon, Icon } from "./Icon.tsx";
import { AiFavicon, AiSourceCard, AiText } from "./AiParts.tsx";
import { useT } from "../prefs.ts";
import type { SearchState } from "../search/session.ts";
import { follow, searchHref, type SearchParams } from "../router.ts";
import type { AiAnswer, PartialAnswer } from "../../src/ai/answer.ts";

/**
 * The AI overview at the top of the "all" tab: it appears when the judge said
 * one would help and the model produced one; it streams in as it is written and
 * folds behind "Show more" when long. A compact disclosure opens the full source list.
 */
export function AiOverview({ state, params }: { state: SearchState; params: SearchParams }) {
	if (params.vertical !== "all" || state.failure) return null;
	const finalAnswer = state.ai?.mode === "overview" ? state.ai.answer : undefined;
	const aiHref = searchHref({ q: params.q, vertical: "ai", window: params.window, sources: params.sources });
	if (finalAnswer) return <OverviewCard answer={finalAnswer} aiHref={aiHref} />;
	const partial = state.aiPartial?.mode === "overview" ? state.aiPartial.answer : undefined;
	if (partial && (partial.heading !== "" || partial.summary !== "")) {
		return <OverviewCard answer={partial} aiHref={aiHref} streaming />;
	}
	// The judge said an overview is coming (or it is being written after the results).
	const waiting = Boolean(state.intent?.overview && !state.ai && !state.ended);
	return waiting ? <OverviewSkeleton /> : null;
}

function OverviewSkeleton() {
	const t = useT();
	return (
		<section class="ai-overview" aria-hidden="true">
			<div class="ai-overview-card is-loading">
				<div class="ai-overview-kicker">
					<AiIcon />
					<span>{t("ai.badge")}</span>
				</div>
				<span class="ai-loading-line ai-loading-line-title" />
				<span class="ai-loading-line" />
				<span class="ai-loading-line ai-loading-line-short" />
			</div>
		</section>
	);
}

function OverviewCard({ answer, aiHref, streaming = false }: { answer: AiAnswer | PartialAnswer; aiHref: string; streaming?: boolean }) {
	const t = useT();
	const [expanded, setExpanded] = useState(false);
	const [overflowing, setOverflowing] = useState(false);
	const [allSources, setAllSources] = useState(false);
	const text = useRef<HTMLParagraphElement>(null);

	useEffect(() => {
		const element = text.current;
		if (!element || expanded) return;
		const check = () => setOverflowing(element.scrollHeight > element.clientHeight + 1);
		check();
		const observer = new ResizeObserver(check);
		observer.observe(element);
		return () => observer.disconnect();
	}, [answer.summary, expanded]);

	return (
		<section class="ai-overview" aria-label={t("ai.badge")} aria-busy={streaming || undefined}>
			<div class="ai-overview-card">
				<div class="ai-overview-kicker">
					<AiIcon />
					<span>{t("ai.badge")}</span>
					<a {...follow(aiHref)} class="text-button">
						{t("tab.ai")}
						<Icon name="arrow_forward" size={18} />
					</a>
				</div>
				{answer.heading && <h2 class="ai-overview-heading">{answer.heading}</h2>}
				<p ref={text} class={`ai-overview-text${expanded ? " is-expanded" : ""}`}>
					<AiText text={answer.summary} sources={answer.sources} />
					{streaming && <span class="ai-stream-caret" aria-hidden="true" />}
				</p>
				<div class="ai-overview-actions">
					{answer.sources.length > 0 && (
						<button type="button" class="text-button ai-source-more" aria-expanded={allSources} onClick={() => setAllSources((value) => !value)}>
							<span class="ai-source-more-icons" aria-hidden="true">
								{answer.sources.slice(0, 3).map((source) => (
									<AiFavicon key={source.n} source={source} />
								))}
							</span>
							{t("ai.sourceCount", { n: answer.sources.length })}
							<Icon name="keyboard_arrow_down" size={18} />
						</button>
					)}
					{overflowing && (
						<button type="button" class="text-button ai-overview-toggle" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
							{expanded ? t("ai.collapse") : t("ai.expand")}
							<Icon name="keyboard_arrow_down" size={18} />
						</button>
					)}
				</div>
				{allSources && (
					<div class="ai-overview-sources">
						{answer.sources.map((source) => (
							<AiSourceCard key={source.n} source={source} />
						))}
					</div>
				)}
			</div>
		</section>
	);
}
