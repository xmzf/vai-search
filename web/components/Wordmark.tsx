import { useT } from "../prefs.ts";
import { follow } from "../router.ts";

/** The mark and the name; `large` adds the word "Search", as on the home page. */
export function Wordmark({ size = "small" }: { size?: "small" | "large" }) {
	const t = useT();
	return (
		<a {...follow("/")} class={`wordmark wordmark-${size}`} aria-label={t("app.name")}>
			<svg class="wordmark-mark" viewBox="0 0 32 32" aria-hidden="true">
				<defs>
					<linearGradient id="wordmark-gradient" x1="0" y1="0" x2="1" y2="1">
						<stop offset="0" stop-color="var(--vai-brand-start)" />
						<stop offset="1" stop-color="var(--vai-brand-end)" />
					</linearGradient>
				</defs>
				<rect x="1" y="1" width="30" height="30" rx="9" fill="url(#wordmark-gradient)" />
				<path d="M9.5 10.5 16 23.5l6.5-13" fill="none" stroke="#fff" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" />
			</svg>
			<span class="wordmark-text">
				<span class="wordmark-name">vAI</span>
				{size === "large" && <span class="wordmark-suffix">Search</span>}
			</span>
		</a>
	);
}
