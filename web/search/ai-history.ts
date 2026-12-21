import { AI_ANSWER_VERSION, type AiAnswer } from "../../src/ai/answer.ts";
import type { SearchParams } from "../router.ts";
import { createStore } from "../store.ts";

const PREFIX = "vai-ai-chat:";
const DISABLED = "vai-ai-history-disabled";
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
		if (event.key === null || event.key === DISABLED || event.key.startsWith(PREFIX)) changed();
	});
}

export function historyEnabled(): boolean {
	try {
		return window.localStorage.getItem(DISABLED) !== "1";
	} catch {
		return false;
	}
}

export function setHistoryEnabled(enabled: boolean): boolean {
	try {
		if (enabled) window.localStorage.removeItem(DISABLED);
		else window.localStorage.setItem(DISABLED, "1");
		changed();
		return true;
	} catch {
		return false;
	}
}

export function readConversation(id: string): Conversation | undefined {
	try {
		const stored = window.localStorage.getItem(PREFIX + id);
		if (!stored) return;
		const conversation = JSON.parse(stored) as Conversation;
		if (conversation.version !== 1 || conversation.id !== id || typeof conversation.params.q !== "string"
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

function keys(): string[] {
	const storage = window.localStorage;
	const result: string[] = [];
	for (let index = 0; index < storage.length; index += 1) {
		const key = storage.key(index);
		if (key?.startsWith(PREFIX)) result.push(key);
	}
	return result;
}

export function conversations(): Conversation[] {
	try {
		return keys().flatMap((key) => {
			const conversation = readConversation(key.slice(PREFIX.length));
			return conversation ? [conversation] : [];
		}).sort((a, b) => b.updatedAt - a.updatedAt);
	} catch {
		return [];
	}
}

function storeConversation(conversation: Conversation): boolean {
	try {
		window.localStorage.setItem(PREFIX + conversation.id, JSON.stringify(conversation));
		for (const old of conversations().slice(MAX_CONVERSATIONS)) window.localStorage.removeItem(PREFIX + old.id);
		changed();
		return true;
	} catch {
		return false;
	}
}

async function write<T>(operation: () => T): Promise<T> {
	return navigator.locks ? navigator.locks.request(HISTORY_LOCK, operation) : operation();
}

export function saveConversation(id: string, { conversationId: _, ...params }: SearchParams, first: SavedTurn): Promise<boolean> {
	return write(() => historyEnabled() && storeConversation({ version: 1, id, params, turns: [first], updatedAt: Date.now() }));
}

export function appendTurn(id: string, turn: SavedTurn): Promise<boolean> {
	return write(() => {
		if (!historyEnabled()) return true;
		const conversation = readConversation(id);
		// Clearing or deleting a conversation in another tab also stops future writes to it.
		if (!conversation || conversation.turns.some((entry) => entry.id === turn.id)) return true;
		const [first, ...rest] = conversation.turns;
		const turns = [first!, ...[...rest, turn].slice(-(MAX_SAVED_TURNS - 1))];
		return storeConversation({ ...conversation, turns, updatedAt: Date.now() });
	});
}

export function deleteConversation(id: string): Promise<void> {
	return write(() => {
		window.localStorage.removeItem(PREFIX + id);
		changed();
	});
}

export function clearConversations(): Promise<void> {
	return write(() => {
		for (const key of keys()) window.localStorage.removeItem(key);
		changed();
	});
}
