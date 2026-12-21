import { ABOUT_SECTIONS } from "../web/about-sections.ts";
import { translate } from "../web/i18n.ts";
import { escapeHtml, pageSeo, publicPage } from "../web/seo.ts";

export function addPublicPageSeo(response: Response, pathname: string): Response {
	const page = publicPage(pathname);
	if (!page || !response.ok || !response.headers.get("content-type")?.startsWith("text/html")) return response;

	const lang = "zh-CN";
	const seo = pageSeo(pathname, lang);
	const t = (key: Parameters<typeof translate>[1]) => escapeHtml(translate(lang, key));
	const rewriter = new HTMLRewriter()
		.on("[data-page-seo]", { element: (element) => { element.remove(); } })
		.on("title", { element: (element) => { element.setInnerContent(seo.title); } })
		.on("head", { element: (element) => { element.append(seo.markup, { html: true }); } });

	if (page === "about") {
		const sections = ABOUT_SECTIONS.map(([title, body]) =>
			`<section class="about-section"><h2 class="about-heading">${t(title)}</h2><p class="about-text">${t(body)}</p></section>`).join("");
		rewriter.on("noscript", { element: (element) => {
			element.setInnerContent(`<main class="about"><h1 class="about-title">${t("about.title")}</h1>${sections}<a href="/">${t("about.back")}</a></main>`, { html: true });
		} });
	} else {
		rewriter.on("noscript", { element: (element) => {
			element.append(`<p class="noscript"><a href="/about">${t("about.title")}</a></p>`, { html: true });
		} });
	}
	return rewriter.transform(response);
}
