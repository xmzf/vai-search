import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon } from "./Icon.tsx";
import { AiFavicon, AiSourceCard, AiText } from "./AiParts.tsx";
import { useT } from "../prefs.ts";
import type { SearchState } from "../search/session.ts";
import type { SearchParams } from "../router.ts";
import type { AiAnswer, PartialAnswer } from "../../src/ai/answer.ts";

/**
 * The AI overview at the top of the "all" tab: it appears when the judge said
 * one would help and the model produced one; it streams in as it is written and
 * folds behind "Show more" when long. Sources sit under the card as site cards.
 */
export function AiOverview({ state, params }: { state: SearchState; params: SearchParams }) {
	if (params.vertical !== "all" || state.failure) return null;
	const finalAnswer = state.ai?.mode === "overview" ? state.ai.answer : undefined;
	if (finalAnswer) return <OverviewCard key={finalAnswer.generatedAt} answer={finalAnswer} />;
	const partial = state.aiPartial?.mode === "overview" ? state.aiPartial.answer : undefined;
	if (partial && (partial.heading !== "" || partial.summary !== "")) {
		return <OverviewCard answer={partial} streaming />;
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
					<Icon name="brightness_auto" size={16} />
					<span>{t("ai.badge")}</span>
				</div>
				<span class="ai-loading-line ai-loading-line-title" />
				<span class="ai-loading-line" />
				<span class="ai-loading-line ai-loading-line-short" />
			</div>
		</section>
	);
}

function OverviewCard({ answer, streaming = false }: { answer: AiAnswer | PartialAnswer; streaming?: boolean }) {
	const t = useT();
	const [expanded, setExpanded] = useState(false);
	const [overflowing, setOverflowing] = useState(false);
	const [allSources, setAllSources] = useState(false);
	const text = useRef<HTMLParagraphElement>(null);

	const resetKey = streaming ? null : answer.summary;
	useLayoutEffect(() => {
		if (streaming) return;
		setExpanded(false);
		setAllSources(false);
		setOverflowing(false);
	}, [resetKey, streaming]);

	useEffect(() => {
		const element = text.current;
		if (!element || expanded) return;
		const check = () => setOverflowing(element.scrollHeight > element.clientHeight + 1);
		check();
		const observer = new ResizeObserver(check);
		observer.observe(element);
		return () => observer.disconnect();
	}, [answer.summary, expanded]);

	const shown = allSources ? answer.sources : answer.sources.slice(0, 3);

	return (
		<section class="ai-overview" aria-label={t("ai.badge")} aria-busy={streaming || undefined}>
			<div class="ai-overview-card">
				<div class="ai-overview-kicker">
					<Icon name="brightness_auto" size={16} />
					<span>{t("ai.badge")}</span>
				</div>
				{answer.heading && <h2 class="ai-overview-heading">{answer.heading}</h2>}
				<p ref={text} class={`ai-overview-text${expanded ? " is-expanded" : ""}`}>
					<AiText text={answer.summary} sources={answer.sources} />
					{streaming && <span class="ai-stream-caret" aria-hidden="true" />}
				</p>
				{overflowing && (
					<button type="button" class="text-button ai-overview-toggle" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
						{expanded ? t("ai.collapse") : t("ai.expand")}
						<Icon name="keyboard_arrow_down" size={18} />
					</button>
				)}
			</div>
			{answer.sources.length > 0 && (
				<div class="ai-overview-sources">
					{shown.map((source) => (
						<AiSourceCard key={source.n} source={source} />
					))}
					{answer.sources.length > 3 && (
						<button type="button" class="ai-source-more" aria-expanded={allSources} onClick={() => setAllSources((value) => !value)}>
							<span class="ai-source-more-icons" aria-hidden="true">
								{answer.sources.slice(3, 6).map((source) => (
									<AiFavicon key={source.n} source={source} />
								))}
							</span>
							<span>{allSources ? t("ai.collapse") : t("ai.showAll")}</span>
						</button>
					)}
				</div>
			)}
		</section>
	);
}
