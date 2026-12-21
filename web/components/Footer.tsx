import { Icon } from "./Icon.tsx";
import { useT } from "../prefs.ts";
import { follow } from "../router.ts";

/** One quiet line at the bottom of every page. */
export function Footer({ home = false }: { home?: boolean }) {
	const t = useT();
	return (
		<footer class="footer">
			<span class="footer-privacy">
				<Icon name="shield" size={16} />
				{t("footer.privacy")}
			</span>
			{!home && <a {...follow("/about")}>{t("footer.about")}</a>}
			<span class="footer-by">{t("footer.by")}</span>
		</footer>
	);
}
