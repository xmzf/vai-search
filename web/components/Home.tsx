import { Icon } from "./Icon.tsx";
import { AiHistory } from "./AiHistory.tsx";
import { AccountMenu } from "./AccountMenu.tsx";
import { Footer } from "./Footer.tsx";
import { HomeBackground } from "./HomeBackground.tsx";
import { SearchBox } from "./SearchBox.tsx";
import { SettingsMenu } from "./SettingsMenu.tsx";
import { Wordmark } from "./Wordmark.tsx";
import { background } from "../backgrounds.ts";
import { setTheme, useT } from "../prefs.ts";
import { follow } from "../router.ts";
import { useStore } from "../store.ts";

function switchTheme() {
	const dark = getComputedStyle(document.documentElement).colorScheme === "dark";
	setTheme(dark ? "light" : "dark");
}

export function Home({ ai = false }: { ai?: boolean }) {
	const t = useT();
	const layout = useStore(background, (state) => state.layout);
	return (
		<div class={`home${layout === "full" ? " is-full" : ""}`}>
			<HomeBackground />
			<header class="home-top">
				<a {...follow("/about")} class="text-button">
					{t("footer.about")}
				</a>
				<AiHistory />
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
				</h1>
				<SearchBox size="large" query="" initialMode={ai ? "ai" : "all"} />
			</main>
			<Footer home />
		</div>
	);
}
