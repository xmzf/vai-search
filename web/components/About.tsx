import { Icon } from "./Icon.tsx";
import { AccountMenu } from "./AccountMenu.tsx";
import { Footer } from "./Footer.tsx";
import { SettingsMenu } from "./SettingsMenu.tsx";
import { Wordmark } from "./Wordmark.tsx";
import { useT } from "../prefs.ts";
import { follow } from "../router.ts";
import { ABOUT_SECTIONS } from "../about-sections.ts";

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
				<div class="topbar-actions">
					<SettingsMenu />
					<AccountMenu />
				</div>
			</header>
			<main class="about">
				<h1 class="about-title">{t("about.title")}</h1>
				{ABOUT_SECTIONS.map(([title, body]) => (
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
