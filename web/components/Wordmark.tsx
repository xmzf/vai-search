import { useT } from "../prefs.ts";
import { follow } from "../router.ts";

/**
 * The name: the V mark is the letter v of "vAI", set in the text itself rather
 * than placed beside it. The page decides how large it is.
 */
export function Wordmark() {
	const t = useT();
	return (
		<a {...follow("/")} class="wordmark" aria-label={t("app.name")}>
			<img class="wordmark-v" src="/v-mark.png" alt="" width="229" height="160" draggable={false} decoding="async" />
			<span class="wordmark-ai">AI</span>
		</a>
	);
}
