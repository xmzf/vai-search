import { AI_ANSWER_VERSION, type AiAnswer } from "../../src/ai/answer.ts";
import type { SearchParams } from "../router.ts";
import { createStore } from "../store.ts";

const PREFIX = "vai-ai-chat:";
const DISABLED = "vai-ai-history-disabled";

// Older, unscoped UUID keys belong to the guest history only.
function prefix(scope: string): string {
	return scope === "guest" ? PREFIX : `${PREFIX}${scope}:`;
}

function preference(scope: string): string {
	return scope === "guest" ? DISABLED : `${DISABLED}:${scope}`;
}
const HISTORY_LOCK = "vai-ai-history-writes";
const MAX_CONVERSATIONS = 25;
const MAX_SAVED_TURNS = 40;

export interface SavedTurn {
	id: string;
	question: string;
	answer: AiAnswer;
}

export interface Conversation {
	version: 1;
	id: string;
	params: Omit<SearchParams, "conversationId">;
	turns: SavedTurn[];
	updatedAt: number;
}

export const historyChanges = createStore(0);

function changed(): void {
	historyChanges.set((version) => version + 1);
}

if (typeof window !== "undefined") {
	window.addEventListener("storage", (event) => {
		if (event.key === null || event.key.startsWith(DISABLED) || event.key.startsWith(PREFIX)) changed();
	});
}

export function historyEnabled(scope: string): boolean {
	try {
		return window.localStorage.getItem(preference(scope)) !== "1";
	} catch {
		return false;
	}
}

export function setHistoryEnabled(scope: string, enabled: boolean): boolean {
	try {
		if (enabled) window.localStorage.removeItem(preference(scope));
		else window.localStorage.setItem(preference(scope), "1");
		changed();
		return true;
	} catch {
		return false;
	}
}

export function readConversation(scope: string, id: string): Conversation | undefined {
	if (id.includes(":")) return;
	try {
		const stored = window.localStorage.getItem(prefix(scope) + id);
		if (!stored) return;
		const conversation = JSON.parse(stored) as Conversation;
		if (conversation.version !== 1 || conversation.id !== id || typeof conversation.params.q !== "string"
			|| conversation.params.vertical !== "ai" || !Array.isArray(conversation.params.sources)
			|| !Number.isFinite(conversation.updatedAt) || !Array.isArray(conversation.turns) || !conversation.turns.length) return;
		if (!conversation.turns.every(({ id: turnId, question, answer }) => typeof turnId === "string" && typeof question === "string"
			&& answer.version === AI_ANSWER_VERSION && answer.mode === "full" && typeof answer.summary === "string"
			&& Array.isArray(answer.sections) && Array.isArray(answer.sources))) return;
		return conversation;
	} catch {
		// A corrupt or inaccessible record should leave the assistant usable.
		return undefined;
	}
}

function keys(scope: string): string[] {
	const start = prefix(scope);
	const storage = window.localStorage;
	const result: string[] = [];
	for (let index = 0; index < storage.length; index += 1) {
		const key = storage.key(index);
		if (key?.startsWith(start) && !key.slice(start.length).includes(":")) result.push(key);
	}
	return result;
}

export function conversations(scope: string): Conversation[] {
	try {
		return keys(scope).flatMap((key) => {
			const conversation = readConversation(scope, key.slice(prefix(scope).length));
			return conversation ? [conversation] : [];
		}).sort((a, b) => b.updatedAt - a.updatedAt);
	} catch {
		return [];
	}
}

function storeConversation(scope: string, conversation: Conversation): boolean {
	if (conversation.id.includes(":")) return false;
	try {
		window.localStorage.setItem(prefix(scope) + conversation.id, JSON.stringify(conversation));
		for (const old of conversations(scope).slice(MAX_CONVERSATIONS)) window.localStorage.removeItem(prefix(scope) + old.id);
		changed();
		return true;
	} catch {
		return false;
	}
}

async function write<T>(operation: () => T): Promise<T> {
	return navigator.locks ? navigator.locks.request(HISTORY_LOCK, operation) : operation();
}

export function saveConversation(scope: string, id: string, { conversationId: _, ...params }: SearchParams, first: SavedTurn): Promise<boolean> {
	return write(() => historyEnabled(scope) && storeConversation(scope, { version: 1, id, params, turns: [first], updatedAt: Date.now() }));
}

export function appendTurn(scope: string, id: string, turn: SavedTurn): Promise<boolean> {
	return write(() => {
		if (!historyEnabled(scope)) return true;
		const conversation = readConversation(scope, id);
		// Clearing or deleting a conversation in another tab also stops future writes to it.
		if (!conversation || conversation.turns.some((entry) => entry.id === turn.id)) return true;
		const [first, ...rest] = conversation.turns;
		const turns = [first!, ...[...rest, turn].slice(-(MAX_SAVED_TURNS - 1))];
		return storeConversation(scope, { ...conversation, turns, updatedAt: Date.now() });
	});
}

export function deleteConversation(scope: string, id: string): Promise<void> {
	return write(() => {
		if (id.includes(":")) return;
		window.localStorage.removeItem(prefix(scope) + id);
		changed();
	});
}

export function clearConversations(scope: string): Promise<void> {
	return write(() => {
		for (const key of keys(scope)) window.localStorage.removeItem(key);
		changed();
	});
}
