/** Who is signed in through 热土引擎, shared by the account menu and the login page. */
import { createStore } from "./store.ts";

export interface SessionUser {
	sub: string;
	name: string;
	email: string;
}

export interface AuthState {
	loaded: boolean;
	user: SessionUser | null;
}

export const auth = createStore<AuthState>({ loaded: false, user: null });

export function initialOf(text: string): string {
	const first = [...text.trim()][0];
	return first ? first.toUpperCase() : "?";
}

export function currentPath(): string {
	return `${window.location.pathname}${window.location.search}`;
}

export function loginHref(next: string): string {
	return `/auth/login?next=${encodeURIComponent(next)}`;
}

/** Asks the Worker who is signed in; a failure simply means "not signed in". */
export async function loadSession(): Promise<void> {
	try {
		const response = await fetch("/api/me", { headers: { accept: "application/json" }, credentials: "same-origin" });
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		const body = (await response.json()) as { authenticated?: boolean; user?: SessionUser | null };
		auth.set({ loaded: true, user: body.authenticated && body.user ? body.user : null });
	} catch {
		auth.set({ loaded: true, user: null });
	}
}

export async function signOut(): Promise<void> {
	try {
		await fetch("/auth/logout", { method: "POST", credentials: "same-origin", headers: { accept: "application/json" } });
	} catch {
		// The cookie may still be there; the next page load will tell the truth.
	}
	auth.set({ loaded: true, user: null });
}
