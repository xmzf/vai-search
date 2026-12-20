import { useT } from "../prefs.ts";
import { follow } from "../router.ts";

/**
 * The name: the V mark is the letter v of "vAI", set in the text itself rather
 * than placed beside it. `large` adds the word "Search", as on the home page.
 */
export function Wordmark({ size = "small" }: { size?: "small" | "large" }) {
	const t = useT();
	return (
		<a {...follow("/")} class={`wordmark wordmark-${size}`} aria-label={t("app.name")}>
			<span class="wordmark-name">
				<img class="wordmark-v" src="/v-mark.png" alt="" width="229" height="160" draggable={false} decoding="async" />
				<span class="wordmark-ai">AI</span>
			</span>
			{size === "large" && <span class="wordmark-suffix">Search</span>}
		</a>
	);
}
