import { Footer } from "./Footer.tsx";
import { SearchBox } from "./SearchBox.tsx";
import { SettingsMenu } from "./SettingsMenu.tsx";
import { Wordmark } from "./Wordmark.tsx";
import { useT } from "../prefs.ts";
import { follow } from "../router.ts";

/** The start page: the name, one search box, and nothing else in the way. */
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
				<h1 class="home-title">
					<Wordmark />
				</h1>
				<SearchBox size="large" query="" />
			</main>
			<Footer />
		</div>
	);
}
