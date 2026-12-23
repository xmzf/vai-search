import { useRef, useState } from "preact/hooks";
import { Icon } from "./Icon.tsx";
import { Popover } from "./Popover.tsx";
import type { IconName } from "../icons.ts";
import {
	background,
	clearCustomBackground,
	setBackground,
	setBackgroundLayout,
	setCustomBackground,
	type BackgroundChoice,
	type BackgroundLayout,
} from "../backgrounds.ts";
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

/** Appearance, background and language, one popover behind a settings icon. */
export function SettingsMenu() {
	const t = useT();
	const theme = useStore(prefs, (state) => state.theme);
	const lang = useStore(prefs, (state) => state.lang);
	const { choice, custom, layout } = useStore(background, (state) => state);
	const [customBusy, setCustomBusy] = useState(false);
	const [customError, setCustomError] = useState<MessageKey | null>(null);
	const fileInput = useRef<HTMLInputElement>(null);

	const pickFile = async (file: File | undefined) => {
		if (!file || customBusy) return;
		setCustomBusy(true);
		const result = await setCustomBackground(file);
		setCustomBusy(false);
		setCustomError(
			result === "ok" ? null : result === "type" ? "background.custom.type" : result === "size" ? "background.custom.size" : "background.custom.storage",
		);
	};

	const presets: { value: BackgroundChoice; label: string; icon: IconName }[] = [
		{ value: "auto", label: t("background.auto"), icon: "brightness_auto" },
		{ value: "nature", label: t("background.nature"), icon: "landscape" },
		{ value: "abstract", label: t("background.abstract"), icon: "image" },
		{ value: "meadow", label: t("background.meadow"), icon: "movie" },
	];

	const removeCustom = async () => {
		setCustomBusy(true);
		const result = await clearCustomBackground();
		setCustomBusy(false);
		setCustomError(result === "ok" ? null : "background.custom.storage");
	};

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

					<h2 class="settings-heading">{t("settings.background")}</h2>
					<div class="settings-options" role="radiogroup" aria-label={t("settings.background")}>
						{presets.map((preset) => (
							<button
								key={preset.value}
								type="button"
								role="radio"
								aria-checked={choice === preset.value}
								class={`settings-option${choice === preset.value ? " is-selected" : ""}`}
								onClick={() => {
									setCustomError(null);
									setBackground(preset.value);
								}}
							>
								<Icon name={preset.icon} size={20} />
								<span>{preset.label}</span>
								{choice === preset.value && <Icon name="check" size={20} />}
							</button>
						))}
						<button
							type="button"
							role="radio"
							aria-checked={choice === "custom"}
							class={`settings-option${choice === "custom" ? " is-selected" : ""}`}
							disabled={customBusy}
							onClick={() => {
								setCustomError(null);
								if (custom) setBackground("custom");
								else fileInput.current?.click();
							}}
						>
							<Icon name="add_photo_alternate" size={20} />
							<span title={custom?.name}>{custom ? custom.name : t("background.custom")}</span>
							{choice === "custom" && <Icon name="check" size={20} />}
						</button>
					</div>
					{custom && (
						<div class="background-custom-actions">
							<button type="button" class="text-button" disabled={customBusy} onClick={() => fileInput.current?.click()}>
								{t("background.custom.replace")}
							</button>
							<button type="button" class="text-button" disabled={customBusy} onClick={() => void removeCustom()}>
								{t("background.custom.remove")}
							</button>
						</div>
					)}
					{customError && <p class="settings-error" role="alert">{t(customError)}</p>}
					<p class="settings-note">{t("background.auto.note")}</p>
					<p class="settings-note">{t("background.custom.note")}</p>
					<input
						ref={fileInput}
						class="visually-hidden"
						type="file"
						accept="image/*"
						aria-label={t("background.custom.choose")}
						onChange={(event) => {
							const input = event.currentTarget as HTMLInputElement;
							const file = input.files?.[0];
							input.value = "";
							void pickFile(file);
						}}
					/>
					<h2 class="settings-heading">{t("settings.backgroundLayout")}</h2>
					<div class="settings-options" role="radiogroup" aria-label={t("settings.backgroundLayout")}>
						{(["landscape", "full"] as const satisfies readonly BackgroundLayout[]).map((value) => (
							<button
								key={value}
								type="button"
								role="radio"
								aria-checked={layout === value}
								class={`settings-option${layout === value ? " is-selected" : ""}`}
								onClick={() => setBackgroundLayout(value)}
							>
								<Icon name={value === "full" ? "wallpaper" : "landscape"} size={20} />
								<span>{t(value === "full" ? "background.layout.full" : "background.layout.landscape")}</span>
								{layout === value && <Icon name="check" size={20} />}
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
