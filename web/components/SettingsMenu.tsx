import { Icon } from "./Icon.tsx";
import { Popover } from "./Popover.tsx";
import { prefs, setLang, setTheme, useT, type Theme } from "../prefs.ts";
import { useStore } from "../store.ts";
import type { MessageKey } from "../i18n.ts";

const THEMES = [
	["system", "theme.system", "brightness_auto"],
	["light", "theme.light", "light_mode"],
	["dark", "theme.dark", "dark_mode"],
] as const;

const LANGUAGES = [
	["zh-CN", "简体中文"],
	["en", "English"],
] as const;

/** Appearance and language, one popover behind a settings icon. */
export function SettingsMenu() {
	const t = useT();
	const theme = useStore(prefs, (state) => state.theme);
	const lang = useStore(prefs, (state) => state.lang);

	return (
		<Popover
			label={t("settings.open")}
			trigger={({ open, toggle, ref }) => (
				<button
					ref={ref}
					type="button"
					class={`icon-button${open ? " is-open" : ""}`}
					aria-label={t("settings.open")}
					title={t("settings.open")}
					aria-expanded={open}
					onClick={toggle}
				>
					<Icon name="settings" size={22} />
				</button>
			)}
		>
			{() => (
				<div class="settings">
					<h2 class="settings-heading">{t("settings.appearance")}</h2>
					<div class="settings-options" role="radiogroup" aria-label={t("settings.appearance")}>
						{THEMES.map(([value, label, icon]) => (
							<button
								key={value}
								type="button"
								role="radio"
								aria-checked={theme === value}
								class={`settings-option${theme === value ? " is-selected" : ""}`}
								onClick={() => setTheme(value as Theme)}
							>
								<Icon name={icon} size={20} />
								<span>{t(label as MessageKey)}</span>
								{theme === value && <Icon name="check" size={20} />}
							</button>
						))}
					</div>
					<h2 class="settings-heading">{t("settings.language")}</h2>
					<div class="settings-options" role="radiogroup" aria-label={t("settings.language")}>
						{LANGUAGES.map(([value, label]) => (
							<button
								key={value}
								type="button"
								role="radio"
								aria-checked={lang === value}
								class={`settings-option${lang === value ? " is-selected" : ""}`}
								onClick={() => setLang(value)}
							>
								<Icon name="language" size={20} />
								<span>{label}</span>
								{lang === value && <Icon name="check" size={20} />}
							</button>
						))}
					</div>
				</div>
			)}
		</Popover>
	);
}
