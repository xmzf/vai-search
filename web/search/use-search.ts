/** Runs one search for a component and keeps its state as the events arrive. */
import { useEffect, useState } from "preact/hooks";
import type { AiAnswer } from "../../src/ai/answer.ts";
import { VERIFICATION_REQUIRED } from "../../src/api/search-protocol.ts";
import { prefs } from "../prefs.ts";
import { searchKey, type SearchParams } from "../router.ts";
import { failedState, reduce, resorted, restoredAnswer, startState, type Failure, type SearchState } from "./session.ts";
import { searchBody, SearchFailure, streamSearch } from "./stream.ts";

/** Runs one search for a component and keeps its state as the events arrive; `attempt` starts it over. */
export function useSearch(params: SearchParams, attempt = 0, saved?: AiAnswer, active = true): SearchState {
	const [state, setState] = useState<SearchState>(() => saved ? restoredAnswer(params, saved) : startState(params));
	// The sort order is part of the page but not of the search: changing it
	// only re-orders what is already here.
	const key = searchKey(params);
	const lang = prefs.get().lang;

	useEffect(() => {
		if (!active || saved) return;
		const controller = new AbortController();
		setState(startState(params));
		// The chosen interface language travels along so the AI writes in it.
		const body = searchBody(params, lang);
		streamSearch(body, (event) => setState((previous) => reduce(previous, event)), controller.signal)
			.then(() => {
				if (!controller.signal.aborted) setState((previous) => (previous.ended ? previous : { ...previous, ended: true }));
			})
			.catch((error: unknown) => {
				if (controller.signal.aborted) return; // a newer search or a departure took over
				setState((previous) => failedState(previous, failureOf(error)));
			});
		return () => controller.abort();
	}, [key, attempt, lang, active, saved]);

	useEffect(() => {
		setState((previous) => resorted(previous, params.sort));
	}, [params.sort]);

	return state;
}

export function failureOf(error: unknown): Failure {
	if (error instanceof SearchFailure) {
		if (error.code === VERIFICATION_REQUIRED) return { kind: "verification", message: "" };
		return error.status === 429 ? { kind: "rate", message: error.message } : { kind: "server", message: error.message };
	}
	return { kind: "network", message: error instanceof Error ? error.message : String(error) };
}
