import { Icon } from "./Icon.tsx";
import { AiHistory } from "./AiHistory.tsx";
import { AccountMenu } from "./AccountMenu.tsx";
import { Footer } from "./Footer.tsx";
import { HomeBackground } from "./HomeBackground.tsx";
import { HomeSnowStack } from "./HomeSnowStack.tsx";
import { SearchBox } from "./SearchBox.tsx";
import { SettingsMenu } from "./SettingsMenu.tsx";
import { Wordmark } from "./Wordmark.tsx";
import { background } from "../backgrounds.ts";
import { useHomeHoliday } from "../home-holidays.ts";
import { setTheme, useT } from "../prefs.ts";
import { follow } from "../router.ts";
import { useStore } from "../store.ts";

function switchTheme() {
	const dark = getComputedStyle(document.documentElement).colorScheme === "dark";
	setTheme(dark ? "light" : "dark");
}

export function Home({ ai = false, showHoliday = false }: { ai?: boolean; showHoliday?: boolean }) {
	const t = useT();
	const { choice, layout } = useStore(background, (state) => state);
	const holiday = useHomeHoliday();
	const activeHoliday = showHoliday && choice === "auto" ? holiday : undefined;
	return (
		<div class={`home${layout === "full" ? " is-full" : ""}`} data-holiday={activeHoliday?.id}>
			<HomeBackground holidayWallpaper={activeHoliday?.wallpaper} />
			<header class="home-top">
				<nav class="home-nav">
					<a {...follow("/about")} class="text-button" title={t("footer.about")}>
						<Icon name="info" size={19} />
						{t("footer.about")}
					</a>
					<AiHistory showIcon />
				</nav>
				<button type="button" class="icon-button theme-switch" onClick={switchTheme}>
					<span class="to-dark" title={t("theme.dark")}>
						<Icon name="dark_mode" size={22} />
						<span class="visually-hidden">{t("theme.dark")}</span>
					</span>
					<span class="to-light" title={t("theme.light")}>
						<Icon name="light_mode" size={22} />
						<span class="visually-hidden">{t("theme.light")}</span>
					</span>
				</button>
				<SettingsMenu />
				<AccountMenu />
			</header>
			<main class="home-main">
				<h1 class="home-title">
					<Wordmark />
					{activeHoliday && <span class="home-holiday-sparks" aria-hidden="true" />}
				</h1>
				<div class="home-search">
					<SearchBox size="large" query="" initialMode={ai ? "ai" : "all"} />
					{activeHoliday?.id === "christmas" && <HomeSnowStack />}
				</div>
			</main>
			<Footer home />
		</div>
	);
}
