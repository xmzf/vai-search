/** Appearance and language, remembered on the device only. */
import { useCallback } from "preact/hooks";
import type { Lang } from "./i18n.ts";
import { translate, type MessageKey } from "./i18n.ts";
import { createStore, useStore } from "./store.ts";

export type Theme = "system" | "light" | "dark";

export interface Prefs {
	theme: Theme;
	lang: Lang;
}

const THEME_KEY = "vai-theme";
const LANG_KEY = "vai-lang";

function read(key: string): string | null {
	try {
		return localStorage.getItem(key);
	} catch {
		return null; // storage can be blocked; preferences then last for the visit
	}
}

function remembered(): Prefs {
	const theme = read(THEME_KEY);
	const lang = read(LANG_KEY);
	return {
		theme: theme === "light" || theme === "dark" ? theme : "system",
		lang: lang === "zh-CN" || lang === "en" ? lang : navigator.language.toLowerCase().startsWith("zh") ? "zh-CN" : "en",
	};
}

/** Sets the attribute the generated color tokens key on, and remembers the choice. */
export function applyTheme(theme: Theme): void {
	const root = document.documentElement;
	if (theme === "system") delete root.dataset.theme;
	else root.dataset.theme = theme;
	try {
		localStorage.setItem(THEME_KEY, theme);
	} catch {
		// Not remembered then; it still applies.
	}
}

export const prefs = createStore<Prefs>(remembered());

export function setTheme(theme: Theme): void {
	applyTheme(theme);
	prefs.set((previous) => ({ ...previous, theme }));
}

export function setLang(lang: Lang): void {
	document.documentElement.lang = lang;
	try {
		localStorage.setItem(LANG_KEY, lang);
	} catch {
		// Not remembered then; it still applies.
	}
	prefs.set((previous) => ({ ...previous, lang }));
}

/** `t(key, vars)` in the interface's current language. */
export function useT(): (key: MessageKey, vars?: Record<string, string | number>) => string {
	const lang = useStore(prefs, (state) => state.lang);
	return useCallback((key: MessageKey, vars?: Record<string, string | number>) => translate(lang, key, vars), [lang]);
}
