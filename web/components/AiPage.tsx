import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { TargetedInputEvent } from "preact";
import { AiFavicon, AiSourceChip, AiText } from "./AiParts.tsx";
import { AiHistory } from "./AiHistory.tsx";
import { AccountMenu } from "./AccountMenu.tsx";
import { FilterBar } from "./FilterBar.tsx";
import { Footer } from "./Footer.tsx";
import { AiIcon, Icon } from "./Icon.tsx";
import { SearchBox } from "./SearchBox.tsx";
import { SettingsMenu } from "./SettingsMenu.tsx";
import { Wordmark } from "./Wordmark.tsx";
import { crumbs } from "../format.ts";
import { auth } from "../auth.ts";
import { prefs, useT } from "../prefs.ts";
import { follow, navigate, searchHref, type SearchParams } from "../router.ts";
import { useStore } from "../store.ts";
import { appendTurn, historyEnabled, readConversation, saveConversation } from "../search/ai-history.ts";
import { failedState, reduce, restoredAnswer, startState, type LaneState, type SearchState } from "../search/session.ts";
import { searchBody, streamSearch } from "../search/stream.ts";
import { failureOf, useSearch } from "../search/use-search.ts";
import type { AiAnswer, AiSource, PartialAnswer } from "../../src/ai/answer.ts";

interface FollowUp {
	id: string;
	question: string;
	state: SearchState;
}

const MAX_CONTEXT_CHARS = 100_000;
const MAX_HISTORY_TURNS = 40;
const MAX_ANSWER_CHARS = 20_000;

/** The plain text of an earlier answer, for the conversation history sent with a follow-up. */
function answerText(state: SearchState): string {
	const answer = state.ai?.mode === "full" ? state.ai.answer : undefined;
	if (!answer) return "";
	const parts = [answer.summary, ...answer.sections.flatMap((section) => section.bullets.map((bullet) => bullet.text))];
	return parts.filter((part) => part !== "").join(" ").slice(0, MAX_ANSWER_CHARS);
}

/** The newest turns that fit in the 100k-character context budget, oldest first. */
function conversationHistory(initialQuestion: string, initial: SearchState, followUps: FollowUp[]): { q: string; a: string }[] {
	const turns = [{ question: initialQuestion, state: initial }, ...followUps]
		.map((turn) => ({ q: turn.question, a: answerText(turn.state) }))
		.filter((turn) => turn.q !== "" && turn.a !== "");
	const kept: { q: string; a: string }[] = [];
	let used = 0;
	for (let index = turns.length - 1; index >= 0 && kept.length < MAX_HISTORY_TURNS; index -= 1) {
		const turn = turns[index]!;
		const cost = turn.q.length + turn.a.length;
		if (used + cost > MAX_CONTEXT_CHARS) break;
		used += cost;
		kept.push(turn);
	}
	return kept.reverse();
}

/**
 * The AI tab: the request as a chat bubble, the model's answer streaming in
 * with inline citations and source chips, a "Sources" panel beside it, and a
 * follow-up box that carries the conversation on without leaving the page.
 */
export function AiPage({ params }: { params: SearchParams }) {
	const { loaded, historyScope } = useStore(auth, (session) => session);
	const t = useT();
	if (params.conversationId && !loaded) return <p class="empty" role="status">{t("auth.loading")}</p>;
	return <ConversationPage params={params} scope={historyScope} sessionLoaded={loaded} />;
}

function ConversationPage({ params: routeParams, scope, sessionLoaded }: { params: SearchParams; scope?: string; sessionLoaded: boolean }) {
	const [attempt, setAttempt] = useState(0);
	const [saved] = useState(() => scope && routeParams.conversationId ? readConversation(scope, routeParams.conversationId) : undefined);
	const missing = Boolean(routeParams.conversationId && !saved);
	const params = saved ? { ...saved.params, conversationId: saved.id } : routeParams;
	const state = useSearch(params, attempt, missing ? undefined : saved?.turns[0]?.answer, !missing);
	const t = useT();
	const lang = useStore(prefs, (preferences) => preferences.lang);

	const [followUps, setFollowUps] = useState<FollowUp[]>(() => missing ? [] : saved?.turns.slice(1).map((turn) => ({
		id: turn.id,
		question: turn.question,
		state: restoredAnswer({ ...params, q: turn.question, page: 1 }, turn.answer),
	})) ?? []);
	const [followText, setFollowText] = useState("");
	const [submitting, setSubmitting] = useState(false);
	const activeRequest = useRef<AbortController | null>(null);
	const savedIds = useRef(new Set(saved?.turns.map((turn) => turn.id)));
	const savedFirst = useRef(Boolean(saved));
	const [readyToReply, setReadyToReply] = useState(Boolean(saved));
	const [storageError, setStorageError] = useState(false);
	const newestTurn = useRef<HTMLDivElement>(null);

	useEffect(() => {
		if (followUps.length > (saved?.turns.length ?? 1) - 1) newestTurn.current?.scrollIntoView({ block: "start" });
	}, [followUps.length]);

	useEffect(() => {
		const answer = state.ai?.answer;
		if (savedFirst.current || missing || !state.ended || !answer || !sessionLoaded) return;
		savedFirst.current = true;
		// Settling the initial save replaces this page. Never discard a draft typed during a slow session lookup.
		if (!scope || !historyEnabled(scope)) {
			setReadyToReply(true);
			return;
		}
		const id = crypto.randomUUID();
		let current = true;
		saveConversation(scope, id, params, { id, question: params.q, answer }).then((success) => {
			if (!current) return;
			if (success) navigate(searchHref({ ...params, conversationId: id }), { replace: true, keepScroll: true });
			else {
				if (historyEnabled(scope)) setStorageError(true);
				setReadyToReply(true);
			}
		}).catch(() => { if (current) setStorageError(true); });
		return () => { current = false; };
	}, [state.ended, state.ai?.answer, missing, scope, sessionLoaded]);

	useEffect(() => {
		if (!scope || !params.conversationId || missing) return;
		for (const turn of followUps) {
			const answer = turn.state.ai?.answer;
			if (!turn.state.ended || !answer || savedIds.current.has(turn.id)) continue;
			savedIds.current.add(turn.id);
			appendTurn(scope, params.conversationId, { id: turn.id, question: turn.question, answer })
				.then((success) => { if (!success) setStorageError(true); })
				.catch(() => setStorageError(true));
		}
	}, [followUps, params.conversationId, missing, scope]);

	useEffect(
		() => () => {
			activeRequest.current?.abort();
		},
		[],
	);

	const resultsHref = searchHref({ ...params, vertical: "all", page: 1 });
	const lastTurn = followUps.at(-1);
	const latestState = followUps.length > 0 ? followUps[followUps.length - 1]!.state : state;
	const latestAnswer = latestState.ai?.mode === "full" ? latestState.ai.answer : undefined;
	const latestPartial = latestState.aiPartial?.mode === "full" ? latestState.aiPartial.answer : undefined;
	const citations = latestAnswer?.sources ?? latestPartial?.sources ?? [];
	const canFollowUp = (readyToReply || storageError) && Boolean(state.ai?.mode === "full" && state.ai.answer) && !state.failure;

	const askFollowUp = (question: string, retryId?: string) => {
		if (question === "" || activeRequest.current) return;
		const history = conversationHistory(params.q, state, followUps.filter((turn) => turn.id !== retryId));
		const turnParams: SearchParams = { ...params, q: question, page: 1 };
		const id = retryId ?? crypto.randomUUID();
		const controller = new AbortController();
		activeRequest.current = controller;
		if (!retryId) setFollowText("");
		setSubmitting(true);
		const turn = { id, question, state: startState(turnParams) };
		setFollowUps((previous) => retryId ? previous.map((entry) => entry.id === retryId ? turn : entry) : [...previous, turn]);
		streamSearch(
			{ ...searchBody(turnParams, lang), history },
			(streamEvent) =>
				setFollowUps((previous) => previous.map((turn) => (turn.id === id ? { ...turn, state: reduce(turn.state, streamEvent) } : turn))),
			controller.signal,
		)
			.then(() => {
				if (controller.signal.aborted) return;
				setFollowUps((previous) =>
					previous.map((turn) => (turn.id === id && !turn.state.ended ? { ...turn, state: { ...turn.state, ended: true } } : turn)),
				);
			})
			.catch((error: unknown) => {
				if (controller.signal.aborted) return;
				setFollowUps((previous) => previous.map((turn) => (turn.id === id ? { ...turn, state: failedState(turn.state, failureOf(error)) } : turn)));
			})
			.finally(() => {
				activeRequest.current = null;
				if (!controller.signal.aborted) setSubmitting(false);
			});
	};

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
			{((!missing && state.status === "searching") || submitting) && (
				<div class="progress" role="progressbar" aria-label={t("status.searching")}>
					<span class="progress-bar" />
				</div>
			)}

			<div class="results results-ai">
				<main class="results-main">
					<div class="ai-thread-actions">
						<AiHistory />
						<a {...follow(searchHref({ q: "", vertical: "ai" }))} class="text-button">{t("ai.history.new")}</a>
					</div>
					{storageError && <p role="status" class="empty-text">{t("ai.history.storageError")}</p>}
					{missing ? (
						<p class="empty-text" role="status">{t("ai.history.missing")}</p>
					) : <Turn question={params.q} state={state} initial onRetry={() => setAttempt((count) => count + 1)} resultsHref={resultsHref} />}
					{followUps.map((turn, index) => (
						<div class="ai-turn" key={turn.id} ref={index === followUps.length - 1 ? newestTurn : undefined}>
							<Turn question={turn.question} state={turn.state}
								onRetry={!submitting && turn === lastTurn ? () => askFollowUp(turn.question, turn.id) : undefined}
								resultsHref={searchHref({ ...params, q: turn.question, vertical: "all", page: 1 })} />
						</div>
					))}
					{canFollowUp && (
						<div class="ai-composer">
							<form class="ai-followup" onSubmit={(event) => {
								event.preventDefault();
								askFollowUp(followText.trim());
							}}>
								<input
									class="ai-followup-input"
									type="text"
									inputmode="text"
									enterkeyhint="send"
									autocomplete="off"
									maxLength={300}
									placeholder={t("ai.followup.placeholder")}
									aria-label={t("ai.followup.label")}
									value={followText}
									onInput={(event: TargetedInputEvent<HTMLInputElement>) => setFollowText(event.currentTarget.value)}
								/>
								<button
									type="submit"
									class="ai-followup-send"
									aria-label={t("ai.followup.send")}
									title={t("ai.followup.send")}
									disabled={submitting || followText.trim() === ""}
								>
									<Icon name="arrow_upward" size={22} />
								</button>
							</form>
						</div>
					)}
				</main>
				{citations.length > 0 && (
					<aside class="ai-citations" aria-label={t("ai.citations")}>
						<h2 class="ai-citations-title">{t("ai.citations")}</h2>
						<ol class="ai-citations-list">
							{citations.map((source) => (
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

interface TurnProps {
	question: string;
	state: SearchState;
	initial?: boolean;
	onRetry?: () => void;
	resultsHref: string;
}

function Turn({ question, state, initial = false, onRetry, resultsHref }: TurnProps) {
	const t = useT();
	const answer = state.ai?.mode === "full" ? state.ai.answer : undefined;
	const partial = state.aiPartial?.mode === "full" ? state.aiPartial.answer : undefined;
	const shown: AiAnswer | PartialAnswer | undefined = answer ?? partial;
	const streaming = !answer && Boolean(partial);
	const failure = state.failure;
	const reason = !shown && !failure && state.ai?.mode === "full" ? state.ai.reason : undefined;
	const waiting = !shown && !failure && !state.ended && reason === undefined;
	const byNumber = useMemo(() => new Map((shown?.sources ?? []).map((source) => [source.n, source])), [shown]);
	const lanes = Object.values(state.lanes).filter((lane): lane is LaneState => Boolean(lane));
	const total = lanes.length;
	const done = lanes.filter((lane) => lane.status === "done" || lane.status === "found" || lane.status === "failed").length;

	return (
		<>
			<div class="ai-question">
				<p class="ai-question-bubble">{question}</p>
			</div>
			{failure ? (
				<div class="empty" role="alert">
					<Icon name="error" size={40} />
					<h2 class="empty-title">
						{t(`status.error.${failure.kind}`)}
					</h2>
					{failure.kind === "rate" && failure.message !== "" && <p class="empty-text">{failure.message}</p>}
					{onRetry && (
						<button type="button" class="button button-filled" onClick={onRetry}>
							<Icon name="refresh" size={18} />
							{t("status.retry")}
						</button>
					)}
					{!initial && (
						<a {...follow(resultsHref)} class="text-button">
							{t("ai.viewResults")}
						</a>
					)}
				</div>
			) : shown ? (
				<article class="ai-answer" aria-live="polite" aria-busy={streaming || undefined}>
					<header class="ai-answer-header">
						<AiIcon />
						<h1 class="ai-answer-heading">{shown.heading || t("tab.ai")}</h1>
						{answer && <CopyAnswer answer={answer} />}
					</header>
					<p class="ai-answer-summary">
						<AiText text={shown.summary} sources={shown.sources} />
						{streaming && shown.sections.length === 0 && <span class="ai-stream-caret" aria-hidden="true" />}
					</p>
					{shown.sections.map((section, index) => (
						<section class="ai-section" key={index}>
							{section.heading && <h2 class="ai-section-title">{section.heading}</h2>}
							<ul class="ai-points">
								{section.bullets.map((bullet, bulletIndex) => {
									const lastBullet = streaming && index === shown.sections.length - 1 && bulletIndex === section.bullets.length - 1;
									return (
										<li class="ai-point" key={bulletIndex}>
											<p class="ai-point-text">
												<AiText text={bullet.text} sources={shown.sources} />
												{lastBullet && <span class="ai-stream-caret" aria-hidden="true" />}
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
									);
								})}
							</ul>
						</section>
					))}
					{!streaming && <p class="ai-disclaimer">{t("ai.disclaimer")}</p>}
				</article>
			) : reason === "insufficient" ? (
				<div class="empty" role="status">
					<AiIcon />
					<h2 class="empty-title">{t("ai.insufficient")}</h2>
					<p class="empty-text">{t("ai.insufficient.hint")}</p>
					<a {...follow(resultsHref)} class="button button-filled">
						{t("ai.viewResults")}
					</a>
				</div>
			) : reason === "limited" ? (
				<div class="empty" role="status">
					<AiIcon />
					<h2 class="empty-title">{t("ai.limited")}</h2>
					<p class="empty-text">{t("ai.limited.hint")}</p>
					<a {...follow(resultsHref)} class="button button-filled">
						{t("ai.viewResults")}
					</a>
				</div>
			) : reason === "failed" || (!waiting && !shown) ? (
				<div class="empty" role="alert">
					<Icon name="error" size={40} />
					<h2 class="empty-title">{t("ai.failed")}</h2>
					<p class="empty-text">{t("ai.failed.hint")}</p>
					<div class="ai-empty-actions">
					{onRetry && (
							<button type="button" class="button button-filled" onClick={onRetry}>
								<Icon name="refresh" size={18} />
								{t("status.retry")}
							</button>
						)}
						<a {...follow(resultsHref)} class="text-button">
							{t("ai.viewResults")}
						</a>
					</div>
				</div>
			) : (
				<div class="ai-loading" role="status" aria-live="polite">
					<span class="ai-loading-icon">
						<AiIcon />
					</span>
					<div class="ai-loading-copy">
						<p class="ai-loading-title">{t("ai.thinking")}</p>
						{total > 0 && <p class="ai-loading-note">{t("ai.thinking.progress", { done, total })}</p>}
					</div>
				</div>
			)}
		</>
	);
}

/** Retain Markdown and give each citation a URL when leaving the search page. */
function CopyAnswer({ answer }: { answer: AiAnswer }) {
	const t = useT();
	const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
	useEffect(() => {
		if (status === "idle") return;
		const timer = window.setTimeout(() => setStatus("idle"), 2500);
		return () => window.clearTimeout(timer);
	}, [status]);

	const copy = async () => {
		const sections = answer.sections.map((section) => {
			const points = section.bullets.map(({ text, cites }) => {
				const refs = cites.map((n) => `[${n}]`).join("");
				return `- ${text} ${refs}`.trimEnd();
			});
			return [section.heading, ...points].join("\n");
		});
		const sources = answer.sources.map(({ n, title, url }) => `[${n}] ${title} ${url}`).join("\n");
		try {
			await navigator.clipboard.writeText([answer.heading, answer.summary, ...sections, sources].filter(Boolean).join("\n\n"));
			setStatus("copied");
		} catch {
			setStatus("failed");
		}
	};

	return (
		<div class="ai-copy">
			<button type="button" class="icon-button" onClick={copy} aria-label={t("ai.copy")} title={t("ai.copy")}>
				<Icon name={status === "copied" ? "check" : "content_copy"} size={19} />
			</button>
			<span role="status">{status !== "idle" && t(status === "copied" ? "ai.copied" : "ai.copyFailed")}</span>
		</div>
	);
}
