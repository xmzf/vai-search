import { Icon } from "./Icon.tsx";
import { Footer } from "./Footer.tsx";
import { SearchBox } from "./SearchBox.tsx";
import { SettingsMenu } from "./SettingsMenu.tsx";
import { Wordmark } from "./Wordmark.tsx";
import { useT } from "../prefs.ts";
import { follow, navigate, searchHref } from "../router.ts";

const EXAMPLES = ["home.example.1", "home.example.2", "home.example.3", "home.example.4"] as const;
const POINTS = ["home.point.engines", "home.point.free", "home.point.privacy"] as const;

/** The start page: the name, one search box, and a few ways in. */
export function Home() {
	const t = useT();
	return (
		<div class="home">
			<div class="home-glow" aria-hidden="true" />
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
					<ul class="home-points">
						{POINTS.map((point) => (
							<li key={point}>
								<Icon name="check" size={16} />
								<span>{t(point)}</span>
							</li>
						))}
					</ul>
				</div>
				<div class="home-search">
					<SearchBox size="large" query="" submit />
					<div class="home-examples">
						<span class="home-examples-label">{t("home.examples")}</span>
						<ul class="home-examples-list">
							{EXAMPLES.map((example) => {
								const query = t(example);
								return (
									<li key={example}>
										<a
											href={searchHref({ q: query })}
											class="chip chip-outline home-example"
											onClick={(event) => {
												if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
												event.preventDefault();
												navigate(searchHref({ q: query }));
											}}
										>
											<Icon name="search" size={15} />
											<span>{query}</span>
										</a>
									</li>
								);
							})}
						</ul>
					</div>
				</div>
			</main>
			<div class="home-footer">
				<Footer />
			</div>
		</div>
	);
}
