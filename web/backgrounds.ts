/** Home background preferences and device-local custom images. */
import { createStore } from "./store.ts";

export type BackgroundChoice = "auto" | "nature" | "abstract" | "meadow" | "custom";
/** `landscape` keeps the artwork along the bottom; `full` covers the whole page. */
export type BackgroundLayout = "landscape" | "full";

const NATURE_WALLPAPERS = [
	"/bg-nature-lake.webp",
	"/bg-nature-coast.webp",
	"/bg-nature-dunes.webp",
	"/bg-nature-forest.webp",
	"/bg-nature-meadow.webp",
	"/bg-nature-river.webp",
] as const;

const ABSTRACT_WALLPAPERS = [
	"/bg-abstract-ink.webp",
	"/bg-abstract-glass.webp",
	"/bg-abstract-copper.webp",
	"/bg-abstract-blue.webp",
	"/bg-abstract-lilac.webp",
	"/bg-abstract-sage.webp",
] as const;

const WALLPAPERS = [...NATURE_WALLPAPERS, ...ABSTRACT_WALLPAPERS];

export const MEADOW_VIDEO = "/bg-meadow.mp4";
export const VIDEO_LOAD_TIMEOUT = 5000;
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

export interface CustomBackground {
	url: string;
	name: string;
}

export interface BackgroundState {
	choice: BackgroundChoice;
	layout: BackgroundLayout;
	custom: CustomBackground | null;
	/** True once the locally stored custom image (if any) has been read. */
	loaded: boolean;
}

const CHOICE_KEY = "vai-background";
const LAYOUT_KEY = "vai-background-layout";
const LAYOUTS: readonly BackgroundLayout[] = ["landscape", "full"];

export interface NetworkInfo {
	saveData?: boolean;
	effectiveType?: string;
	downlink?: number;
}

/** Automatic choices use only still images. A manually selected video also has a still fallback. */
export function resolveWallpaper(choice: BackgroundChoice, random: number): string {
	if (choice === "meadow") return "/bg-nature-meadow.webp";
	const pool = choice === "nature" ? NATURE_WALLPAPERS : choice === "abstract" ? ABSTRACT_WALLPAPERS : WALLPAPERS;
	return pool[Math.floor(random * pool.length)] ?? pool[0]!;
}

/** Explicitly selected video is skipped on slow or data-saving connections. */
export function goodNetwork(connection: NetworkInfo | undefined): boolean {
	if (!connection) return true;
	if (connection.saveData) return false;
	if (connection.effectiveType === "slow-2g" || connection.effectiveType === "2g") return false;
	return !(typeof connection.downlink === "number" && Number.isFinite(connection.downlink) && connection.downlink > 0 && connection.downlink < 0.5);
}

export function isCustomImage(file: { type: string; name: string }): boolean {
	if (file.type) return file.type.startsWith("image/");
	const extension = file.name.toLowerCase().split(".").pop() ?? "";
	return ["jpg", "jpeg", "png", "webp", "gif", "avif", "bmp", "svg"].includes(extension);
}

export function normalizeBackgroundChoice(stored: string | null): BackgroundChoice {
	switch (stored) {
		case "nature":
		case "abstract":
		case "meadow":
		case "custom":
			return stored;
		default:
			// The previous "classic" still choice now uses the new still-image collection.
			return "auto";
	}
}

function readChoice(): BackgroundChoice {
	try {
		return normalizeBackgroundChoice(window.localStorage.getItem(CHOICE_KEY));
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
		return LAYOUTS.includes(stored as BackgroundLayout) ? (stored as BackgroundLayout) : "full";
	} catch {
		return "full";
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
	layout: typeof window === "undefined" ? "full" : readLayout(),
	custom: null,
	loaded: typeof window === "undefined",
});

const DB_NAME = "vai-search-local";
const STORE_NAME = "background";
const CUSTOM_KEY = "custom";

interface StoredCustom {
	blob: Blob;
	kind: "image";
	static?: true;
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
	if (!stored || !(stored.blob instanceof Blob) || stored.kind !== "image" || typeof stored.name !== "string") {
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

/** Decode one frame and resize large uploads before storing them locally. */
async function stillImage(blob: Blob): Promise<Blob> {
	const bitmap = await createImageBitmap(blob);
	try {
		const scale = Math.min(1, 2560 / Math.max(bitmap.width, bitmap.height));
		const canvas = document.createElement("canvas");
		canvas.width = Math.max(1, Math.round(bitmap.width * scale));
		canvas.height = Math.max(1, Math.round(bitmap.height * scale));
		const context = canvas.getContext("2d");
		if (!context) throw new Error("Canvas is unavailable");
		context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
		return await new Promise<Blob>((resolve, reject) => {
			canvas.toBlob((image) => image ? resolve(image) : reject(new Error("Image encoding failed")), "image/webp", 0.88);
		});
	} finally {
		bitmap.close();
	}
}

function applyCustom(custom: CustomBackground | null, choice: BackgroundChoice): void {
	const previous = background.get().custom;
	background.set((state) => ({ ...state, custom, choice, loaded: true }));
	if (previous && previous.url !== custom?.url) URL.revokeObjectURL(previous.url);
}

async function restoreCustom(): Promise<void> {
	let custom: CustomBackground | null = null;
	try {
		const stored = await readStoredCustom();
		if (stored) {
			// Images saved by the former picker may be animated. Decode one frame.
			const blob = stored.static ? stored.blob : await stillImage(stored.blob);
			custom = { url: URL.createObjectURL(blob), name: stored.name };
		}
	} catch {
		// A missing image or unavailable storage falls back to the built-in collection.
	}
	const choice = background.get().choice;
	if (choice === "custom" && !custom) {
		persistChoice("auto");
		applyCustom(null, "auto");
	} else {
		applyCustom(custom, choice);
	}
}

const customRestored = typeof window === "undefined" ? Promise.resolve() : restoreCustom();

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

/** Saves one still frame of a local picture. Its contents never leave the device. */
export async function setCustomBackground(file: File): Promise<CustomResult> {
	if (!isCustomImage(file)) return "type";
	if (file.size > MAX_IMAGE_BYTES) return "size";
	await customRestored;
	let blob: Blob;
	try {
		blob = await stillImage(file);
	} catch {
		return "type";
	}
	try {
		await writeStoredCustom({ blob, kind: "image", name: file.name, static: true });
		applyCustom({ url: URL.createObjectURL(blob), name: file.name }, "custom");
		persistChoice("custom");
	} catch {
		return "storage";
	}
	return "ok";
}

export async function clearCustomBackground(): Promise<"ok" | "storage"> {
	await customRestored;
	try {
		await removeStoredCustom();
	} catch {
		return "storage";
	}
	const previous = background.get().choice;
	const choice = previous === "custom" ? "auto" : previous;
	if (choice !== previous) persistChoice(choice);
	applyCustom(null, choice);
	return "ok";
}
