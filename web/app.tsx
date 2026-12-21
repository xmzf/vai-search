import { useEffect } from "preact/hooks";
import { About } from "./components/About.tsx";
import { Home } from "./components/Home.tsx";
import { Results } from "./components/Results.tsx";
import { VerificationDialog } from "./components/VerificationDialog.tsx";
import { prefs, useT } from "./prefs.ts";
import { useStore } from "./store.ts";
import { route, searchKey } from "./router.ts";
import { pageSeo } from "./seo.ts";

/** The address decides the page: the start page, a search, or the about page. */
export function App() {
	const current = useStore(route, (state) => state);
	const lang = useStore(prefs, (state) => state.lang);
	const t = useT();

	useEffect(() => {
		document.documentElement.lang = lang;
	}, [lang]);

	const title = current.name === "search" ? t("app.title.search", { q: current.params.q }) : current.name === "about" ? t("about.title") : t("app.title");
	const pathname = window.location.pathname;
	useEffect(() => {
		document.title = title;
	}, [title]);
	useEffect(() => {
		const { markup } = pageSeo(pathname, lang);
		document.head.querySelectorAll("[data-page-seo]").forEach((element) => element.remove());
		document.head.insertAdjacentHTML("beforeend", markup);
	}, [pathname, lang]);

	useEffect(() => {
		// "/" puts the cursor in the search box, as it does on other search engines.
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
			const active = document.activeElement as HTMLElement | null;
			if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)) return;
			event.preventDefault();
			document.querySelector<HTMLInputElement>(".searchbox input")?.focus();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, []);

	if (current.name === "about") return <About />;
	// A new search gets a fresh page: the component is keyed by what the server sees.
	if (current.name === "search" && current.params.q !== "") {
		return <><Results key={searchKey(current.params)} params={current.params} /><VerificationDialog /></>;
	}
	const ai = current.name === "search" && current.params.vertical === "ai";
	return <Home key={String(ai)} ai={ai} />;
}
