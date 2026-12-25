/** A tiny observable holder: the whole of the state management the app needs. */
import { useEffect, useReducer } from "preact/hooks";

export interface Store<T> {
	get(): T;
	set(next: T | ((previous: T) => T)): void;
	subscribe(listener: () => void): () => void;
}

export function createStore<T>(initial: T): Store<T> {
	let state = initial;
	const listeners = new Set<() => void>();
	return {
		get: () => state,
		set(next) {
			state = typeof next === "function" ? (next as (previous: T) => T)(state) : next;
			for (const listener of listeners) listener();
		},
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
	};
}

/**
 * Reads a slice of the store and re-renders when the store changes. Slices
 * must be values or references the store keeps stable, such as a field of an
 * immutable state object.
 */
export function useStore<T, U>(store: Store<T>, select: (state: T) => U): U {
	const [, rerender] = useReducer((count: number) => count + 1, 0);
	const snapshot = store.get();
	useEffect(() => {
		const unsubscribe = store.subscribe(() => rerender(0));
		// A fast async update can land between the initial render and subscription.
		if (!Object.is(snapshot, store.get())) rerender(0);
		return unsubscribe;
	}, [store]);
	return select(snapshot);
}
