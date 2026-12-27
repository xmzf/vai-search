/** One NDJSON event per read, including the optional overview after results. */
import type { SearchEvent } from "../pipeline.ts";

const encoder = new TextEncoder();
const errorRow = () => encoder.encode('{"type":"error","message":"Search failed"}\n');

export function searchStream(
	request: AbortSignal,
	deadline: AbortSignal,
	source: (signal: AbortSignal) => AsyncGenerator<SearchEvent>,
): ReadableStream<Uint8Array> {
	const cancelled = new AbortController();
	const signal = AbortSignal.any([request, deadline, cancelled.signal]);
	let events: AsyncGenerator<SearchEvent> | undefined;
	let ended = false;
	let onAbort: () => void;

	function detach() {
		ended = true;
		signal.removeEventListener("abort", onAbort);
	}

	function cancel() {
		detach();
		cancelled.abort();
		// A generator may still be awaiting a source. Never stall the response
		// while that source unwinds, even if it ignores the abort signal.
		void events?.return(undefined).catch(() => {});
	}

	return new ReadableStream<Uint8Array>({
		start(controller) {
			onAbort = () => {
				cancel();
				if (deadline.aborted && !request.aborted) controller.enqueue(errorRow());
				controller.close();
			};
			if (signal.aborted) onAbort();
			else signal.addEventListener("abort", onAbort, { once: true });
		},
		async pull(controller) {
			if (ended) return;
			try {
				events ??= source(signal);
				const step = await events.next();
				if (ended) return;
				if (step.done) {
					detach();
					controller.close();
				} else {
					controller.enqueue(encoder.encode(`${JSON.stringify(step.value)}\n`));
				}
			} catch {
				if (ended) return;
				cancel();
				controller.enqueue(errorRow());
				controller.close();
			}
		},
		cancel,
	}, { highWaterMark: 0 });
}
