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
	/** Absent until the Worker confirms either a guest or an account. */
	historyScope?: string;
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

let sessionRequest = 0;
const channel = typeof window !== "undefined" && typeof BroadcastChannel === "function" ? new BroadcastChannel("vai-session") : undefined;

// sub can be an email. Keep raw account information out of storage keys.
async function accountScope(sub: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sub));
	return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function loadSession(announce = true): Promise<void> {
	const request = ++sessionRequest;
	try {
		const response = await fetch("/api/me", {
			headers: { accept: "application/json" }, credentials: "same-origin", signal: AbortSignal.timeout(6_000),
		});
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		const body = (await response.json()) as { authenticated?: boolean; user?: SessionUser | null };
		if (body.authenticated !== false && !(body.authenticated === true && body.user?.sub)) throw new Error("Invalid session");
		const user = body.authenticated ? body.user! : null;
		const historyScope = user ? await accountScope(user.sub) : "guest";
		if (request !== sessionRequest) return;
		auth.set({ loaded: true, user, historyScope });
		if (announce) channel?.postMessage(historyScope);
	} catch {
		if (request === sessionRequest) auth.set({ loaded: true, user: null });
	}
}

channel?.addEventListener("message", (event) => {
	if (event.data !== auth.get().historyScope) void loadSession(false);
});

export async function signOut(): Promise<void> {
	const request = ++sessionRequest;
	try {
		const response = await fetch("/auth/logout", { method: "POST", credentials: "same-origin", headers: { accept: "application/json" } });
		if (!response.ok) throw new Error(`HTTP ${response.status}`);
		if (request !== sessionRequest) return;
		auth.set({ loaded: true, user: null, historyScope: "guest" });
		channel?.postMessage("guest");
	} catch {
		if (request === sessionRequest) await loadSession();
	}
}
