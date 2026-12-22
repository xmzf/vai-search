import { createStore } from "../store.ts";

export interface PendingVerification {
	siteKey: string;
	waiters: Set<(verified: boolean) => void>;
}

export const verification = createStore<PendingVerification | null>(null);

/** All requests waiting on the current browser verification share the same dialog. */
export function requestVerification(siteKey: string, signal: AbortSignal): Promise<boolean> {
	signal.throwIfAborted();
	const pending = verification.get() ?? { siteKey, waiters: new Set<(verified: boolean) => void>() };
	return new Promise((resolve, reject) => {
		const settle = (verified: boolean) => {
			signal.removeEventListener("abort", abort);
			pending.waiters.delete(settle);
			resolve(verified);
		};
		const abort = () => {
			pending.waiters.delete(settle);
			if (pending.waiters.size === 0 && verification.get() === pending) verification.set(null);
			reject(signal.reason);
		};
		pending.waiters.add(settle);
		signal.addEventListener("abort", abort, { once: true });
		if (verification.get() !== pending) verification.set(pending);
	});
}

export function finishVerification(pending: PendingVerification, verified: boolean): void {
	if (verification.get() !== pending) return;
	verification.set(null);
	for (const settle of pending.waiters) settle(verified);
}
