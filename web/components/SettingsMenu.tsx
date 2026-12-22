import { useRef, useState } from "preact/hooks";
import { Icon } from "./Icon.tsx";
import { Popover } from "./Popover.tsx";
import type { IconName } from "../icons.ts";
import {
	VIDEO_BACKGROUNDS,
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
	const [customError, setCustomError] = useState<MessageKey | null>(null);
	const fileInput = useRef<HTMLInputElement>(null);

	const pickFile = async (file: File | undefined) => {
		if (!file) return;
		const result = await setCustomBackground(file);
		setCustomError(
			result === "ok" ? null : result === "type" ? "background.custom.type" : result === "size" ? "background.custom.size" : "background.custom.storage",
		);
	};

	const presets: { value: BackgroundChoice; label: string; thumb?: string; icon: IconName; note?: string }[] = [
		{ value: "auto", label: t("background.auto"), icon: "brightness_auto" },
		...VIDEO_BACKGROUNDS.map((video) => ({ value: video.id as BackgroundChoice, label: t(video.label), thumb: video.thumb, icon: "movie" as IconName })),
		{ value: "classic", label: t("background.classic"), icon: "landscape" },
	];
	const customLabel = custom ? custom.name : t("background.custom.choose");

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
					<div class="background-grid" role="radiogroup" aria-label={t("settings.background")}>
						{presets.map((preset) => (
							<button
								key={preset.value}
								type="button"
								role="radio"
								aria-checked={choice === preset.value}
								class={`background-card${choice === preset.value ? " is-selected" : ""}`}
								onClick={() => {
									setCustomError(null);
									setBackground(preset.value);
								}}
							>
								<span class="background-card-art">
									{preset.thumb ? (
										<img src={preset.thumb} alt="" loading="lazy" decoding="async" />
									) : preset.value === "classic" ? (
										<img class="background-card-art-light" src="/sunrise.webp" alt="" loading="lazy" decoding="async" />
									) : (
										<Icon name={preset.icon} size={26} />
									)}
								</span>
								<span class="background-card-label">{preset.label}</span>
								{choice === preset.value && (
									<span class="background-card-check">
										<Icon name="check" size={16} />
									</span>
								)}
							</button>
						))}
						<button
							type="button"
							role="radio"
							aria-checked={choice === "custom"}
							class={`background-card background-card-custom${choice === "custom" && custom ? " is-selected" : ""}${custom ? "" : " is-empty"}`}
							onClick={() => {
								if (custom) {
									setCustomError(null);
									setBackground("custom");
								} else {
									fileInput.current?.click();
								}
							}}
						>
							<span class="background-card-art">
								{custom ? (
									custom.kind === "image" ? (
										<img src={custom.url} alt="" />
									) : (
										<video src={custom.url} muted playsInline preload="metadata" tabIndex={-1} />
									)
								) : (
									<Icon name="add_photo_alternate" size={26} />
								)}
							</span>
							<span class="background-card-label">{custom ? custom.name : t("background.custom")}</span>
							{choice === "custom" && custom && (
								<span class="background-card-check">
									<Icon name="check" size={16} />
								</span>
							)}
						</button>
					</div>
					<input
						ref={fileInput}
						class="visually-hidden"
						type="file"
						accept="image/*,video/*"
						aria-label={t("background.custom.choose")}
						onChange={(event) => {
							const input = event.currentTarget as HTMLInputElement;
							const file = input.files?.[0];
							input.value = "";
							void pickFile(file);
						}}
					/>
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
					<div class="background-custom-actions">
						<button type="button" class="text-button" onClick={() => fileInput.current?.click()}>
							{custom ? t("background.custom.replace") : t("background.custom.choose")}
						</button>
						{custom && (
							<button type="button" class="text-button" onClick={() => void clearCustomBackground()}>
								{t("background.custom.remove")}
							</button>
						)}
					</div>
					{customError ? (
						<p class="settings-error" role="alert">
							{t(customError)}
						</p>
					) : (
						<p class="settings-note">{t("background.auto.note")}</p>
					)}
					<p class="settings-note">{t("background.custom.note")}</p>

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
