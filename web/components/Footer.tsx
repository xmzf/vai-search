import { useT } from "../prefs.ts";
import { follow } from "../router.ts";

/** One quiet line at the bottom of every page. */
export function Footer() {
	const t = useT();
	return (
		<footer class="footer">
			<span>{t("footer.privacy")}</span>
			<span aria-hidden="true">·</span>
			<a {...follow("/about")}>{t("footer.about")}</a>
			<span class="footer-by">{t("footer.by")}</span>
		</footer>
	);
}
