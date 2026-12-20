import { Icon } from "./Icon.tsx";
import { Footer } from "./Footer.tsx";
import { SearchBox } from "./SearchBox.tsx";
import { SettingsMenu } from "./SettingsMenu.tsx";
import { Wordmark } from "./Wordmark.tsx";
import { useT } from "../prefs.ts";
import { follow } from "../router.ts";

const SECTIONS = [
	["about.what.title", "about.what.body"],
	["about.sources.title", "about.sources.body"],
	["about.privacy.title", "about.privacy.body"],
	["about.limits.title", "about.limits.body"],
	["about.credits.title", "about.credits.body"],
] as const;

/** What this is, where results come from, and what is and is not kept. */
export function About() {
	const t = useT();
	return (
		<div class="page">
			<header class="topbar">
				<Wordmark />
				<div class="topbar-spacer" />
				<a {...follow("/")} class="text-button">
					<Icon name="arrow_back" size={18} />
					<span>{t("about.back")}</span>
				</a>
				<SettingsMenu />
			</header>
			<main class="about">
				<h1 class="about-title">{t("about.title")}</h1>
				{SECTIONS.map(([title, body]) => (
					<section class="about-section" key={title}>
						<h2 class="about-heading">{t(title)}</h2>
						<p class="about-text">{t(body)}</p>
					</section>
				))}
			</main>
			<Footer />
		</div>
	);
}
