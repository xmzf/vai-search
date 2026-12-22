/**
 * The start page backdrop: one short loop (picked at random on each visit),
 * the original still artwork, or a file the user keeps on this device only.
 */
import { createStore } from "./store.ts";

export type BackgroundChoice = "auto" | "meadow" | "classic" | "custom";
export type BackgroundScene = "classic" | "meadow" | "custom";
export type CustomKind = "image" | "video";
/** `landscape` keeps the artwork along the bottom; `full` covers the whole page. */
export type BackgroundLayout = "landscape" | "full";

export interface VideoBackground {
	id: "meadow";
	label: "background.meadow";
	src: string;
	thumb: string;
}

export const VIDEO_BACKGROUNDS: readonly VideoBackground[] = [
	{ id: "meadow", label: "background.meadow", src: "/bg-meadow.mp4", thumb: "/bg-meadow-thumb.jpg" },
];

export interface CustomBackground {
	url: string;
	kind: CustomKind;
	name: string;
}

export interface BackgroundState {
	choice: BackgroundChoice;
	layout: BackgroundLayout;
	custom: CustomBackground | null;
	/** True once the locally stored custom file (if any) has been read. */
	loaded: boolean;
}

const CHOICE_KEY = "vai-background";
const LAYOUT_KEY = "vai-background-layout";
const CHOICES: readonly BackgroundChoice[] = ["auto", "meadow", "classic", "custom"];
const LAYOUTS: readonly BackgroundLayout[] = ["landscape", "full"];

/** A slow connection should keep the original still background instead. */
export const VIDEO_LOAD_TIMEOUT = 5000;
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 60 * 1024 * 1024;

export interface NetworkInfo {
	saveData?: boolean;
	effectiveType?: string;
	downlink?: number;
}

export interface SceneContext {
	/** Phones and narrow screens default to the still artwork. */
	mobile: boolean;
	/** A value in [0, 1), fixed for this page load so navigating does not reshuffle. */
	random: number;
	hasCustom: boolean;
}

/** Which backdrop a choice resolves to right now. */
export function resolveScene(choice: BackgroundChoice, context: SceneContext): BackgroundScene {
	if (choice === "classic" || choice === "meadow") return choice;
	if (choice === "custom" && context.hasCustom) return "custom";
	// A missing custom file falls back to the automatic choice.
	if (context.mobile) return "classic";
	return context.random < 0.5 ? "meadow" : "classic";
}

/** Whether the connection looks good enough to fetch a background loop. */
export function goodNetwork(connection: NetworkInfo | undefined): boolean {
	if (!connection) return true;
	if (connection.saveData) return false;
	if (connection.effectiveType === "slow-2g" || connection.effectiveType === "2g") return false;
	if (typeof connection.downlink === "number" && Number.isFinite(connection.downlink) && connection.downlink > 0 && connection.downlink < 0.5) {
		return false;
	}
	return true;
}

/**
 * Whether a video layer should be attempted. In automatic mode the system's
 * reduced-motion setting keeps the still background; an explicit pick plays.
 */
export function shouldPlayVideo(choice: BackgroundChoice, environment: { connection?: NetworkInfo; reducedMotion?: boolean }): boolean {
	if (!goodNetwork(environment.connection)) return false;
	if (environment.reducedMotion && choice === "auto") return false;
	return true;
}

export function customKindOf(file: { type: string; name: string }): CustomKind | undefined {
	if (file.type.startsWith("image/")) return "image";
	if (file.type.startsWith("video/")) return "video";
	// Some systems report an empty type for uncommon extensions.
	const extension = file.name.toLowerCase().split(".").pop() ?? "";
	if (["jpg", "jpeg", "png", "webp", "gif", "avif", "bmp"].includes(extension)) return "image";
	if (["mp4", "webm", "mov", "m4v", "ogv"].includes(extension)) return "video";
	return undefined;
}

function readChoice(): BackgroundChoice {
	try {
		const stored = window.localStorage.getItem(CHOICE_KEY);
		return CHOICES.includes(stored as BackgroundChoice) ? (stored as BackgroundChoice) : "auto";
	} catch {
		return "auto";
	}
}

function persistChoice(choice: BackgroundChoice): void {
	try {
		window.localStorage.setItem(CHOICE_KEY, choice);
	} catch {
		// Storage can be blocked; the choice then lasts for the visit.
	}
}

function readLayout(): BackgroundLayout {
	try {
		const stored = window.localStorage.getItem(LAYOUT_KEY);
		return LAYOUTS.includes(stored as BackgroundLayout) ? (stored as BackgroundLayout) : "landscape";
	} catch {
		return "landscape";
	}
}

function persistLayout(layout: BackgroundLayout): void {
	try {
		window.localStorage.setItem(LAYOUT_KEY, layout);
	} catch {
		// Storage can be blocked; the layout then lasts for the visit.
	}
}

export const background = createStore<BackgroundState>({
	choice: typeof window === "undefined" ? "auto" : readChoice(),
	layout: typeof window === "undefined" ? "landscape" : readLayout(),
	custom: null,
	loaded: typeof window === "undefined",
});

/** One random draw per page load: each visit picks a loop, moving around does not. */
export const AUTO_RANDOM = Math.random();

const DB_NAME = "vai-search-local";
const STORE_NAME = "background";
const CUSTOM_KEY = "custom";

interface StoredCustom {
	blob: Blob;
	kind: CustomKind;
	name: string;
}

function openDatabase(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, 1);
		request.onupgradeneeded = () => {
			const db = request.result;
			if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error ?? new Error("IndexedDB is unavailable"));
	});
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
	const db = await openDatabase();
	try {
		return await new Promise<T>((resolve, reject) => {
			const transaction = db.transaction(STORE_NAME, mode);
			const request = run(transaction.objectStore(STORE_NAME));
			let result: T;
			request.onsuccess = () => {
				result = request.result;
			};
			transaction.oncomplete = () => resolve(result);
			transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB request failed"));
			transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB request was aborted"));
		});
	} finally {
		db.close();
	}
}

async function readStoredCustom(): Promise<StoredCustom | undefined> {
	const stored = await withStore<StoredCustom | undefined>("readonly", (store) => store.get(CUSTOM_KEY));
	if (!stored || !(stored.blob instanceof Blob) || (stored.kind !== "image" && stored.kind !== "video") || typeof stored.name !== "string") {
		return undefined;
	}
	return stored;
}

function writeStoredCustom(record: StoredCustom): Promise<unknown> {
	return withStore("readwrite", (store) => store.put(record, CUSTOM_KEY));
}

function removeStoredCustom(): Promise<unknown> {
	return withStore("readwrite", (store) => store.delete(CUSTOM_KEY));
}

function applyCustom(custom: CustomBackground | null): void {
	const previous = background.get().custom;
	if (previous && previous.url !== custom?.url) URL.revokeObjectURL(previous.url);
	background.set((state) => ({ ...state, custom }));
}

async function restoreCustom(): Promise<void> {
	let custom: CustomBackground | null = null;
	try {
		const stored = await readStoredCustom();
		if (stored) custom = { url: URL.createObjectURL(stored.blob), kind: stored.kind, name: stored.name };
	} catch {
		// Private modes and blocked storage simply leave the built-in choices.
	}
	background.set((state) => ({ ...state, custom, loaded: true }));
}

if (typeof window !== "undefined") void restoreCustom();

export function setBackground(choice: BackgroundChoice): void {
	if (choice === "custom" && !background.get().custom) return;
	persistChoice(choice);
	background.set((state) => ({ ...state, choice }));
}

export function setBackgroundLayout(layout: BackgroundLayout): void {
	if (!LAYOUTS.includes(layout)) return;
	persistLayout(layout);
	background.set((state) => ({ ...state, layout }));
}

export type CustomResult = "ok" | "type" | "size" | "storage";

/** Saves a local picture or video as the custom backdrop; it never leaves this device. */
export async function setCustomBackground(file: File): Promise<CustomResult> {
	const kind = customKindOf(file);
	if (!kind) return "type";
	if (file.size > (kind === "image" ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES)) return "size";
	try {
		await writeStoredCustom({ blob: file, kind, name: file.name });
		applyCustom({ url: URL.createObjectURL(file), kind, name: file.name });
	} catch {
		return "storage";
	}
	persistChoice("custom");
	background.set((state) => ({ ...state, choice: "custom" }));
	return "ok";
}

export async function clearCustomBackground(): Promise<void> {
	try {
		await removeStoredCustom();
	} catch {
		// The choice still falls back even if the stored copy could not be removed.
	}
	applyCustom(null);
	if (background.get().choice === "custom") {
		persistChoice("auto");
		background.set((state) => ({ ...state, choice: "auto" }));
	}
}
