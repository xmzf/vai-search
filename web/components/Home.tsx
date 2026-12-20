import { Footer } from "./Footer.tsx";
import { SearchBox } from "./SearchBox.tsx";
import { SettingsMenu } from "./SettingsMenu.tsx";
import { Wordmark } from "./Wordmark.tsx";
import { useT } from "../prefs.ts";
import { follow } from "../router.ts";

/** The start page: the name, one search box, and nothing in the way. */
export function Home() {
	const t = useT();
	return (
		<div class="home">
			<header class="home-top">
				<a {...follow("/about")} class="text-button">
					{t("footer.about")}
				</a>
				<SettingsMenu />
			</header>
			<main class="home-main">
				<div class="home-brand">
					<Wordmark size="large" />
					<p class="home-tagline">{t("app.tagline")}</p>
				</div>
				<SearchBox size="large" query="" withButton />
			</main>
			<div class="home-footer">
				<p class="home-engines">{t("footer.engines")}</p>
				<Footer />
			</div>
		</div>
	);
}
