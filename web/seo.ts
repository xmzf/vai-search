import { translate, type Lang } from "./i18n.ts";

const SITE = "https://s.xmzf.space";
const HOME = `${SITE}/`;
const NAME = "vAI Search";
const descriptions = {
	home: {
		"zh-CN": "vAI Search 是免费的多引擎搜索。一次查找网页、资讯、图片、视频、论文和代码，合并重复结果，无需注册。",
		en: "vAI Search is a free, multi-engine search tool. Search the web, news, images, videos, academic papers, and code from one box, without an account.",
	},
	about: {
		"zh-CN": "了解 vAI Search 如何汇总并排序多引擎结果、各搜索类别使用哪些来源，以及如何处理查询和浏览器偏好。",
		en: "Learn how vAI Search combines and ranks results, which sources it uses across search categories, and how it handles queries and browser preferences.",
	},
} as const;

export function publicPage(pathname: string): "home" | "about" | null {
	if (pathname === "/") return "home";
	if (pathname === "/about" || pathname === "/about/") return "about";
	return null;
}

export function escapeHtml(value: string): string {
	return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

export function pageSeo(pathname: string, lang: Lang) {
	const page = publicPage(pathname);
	if (!page) return { title: NAME, markup: '<meta data-page-seo name="robots" content="noindex">' };

	const title = translate(lang, page === "home" ? "app.title" : "about.title");
	const description = descriptions[page][lang];
	const canonical = page === "home" ? HOME : `${SITE}/about`;
	const image = `${SITE}/icon-512.png`;
	const websiteId = `${HOME}#website`;
	const schema = [
		{
			"@context": "https://schema.org", "@type": "WebSite", "@id": websiteId,
			name: NAME, url: HOME, description: descriptions.home[lang], inLanguage: ["zh-CN", "en"],
			publisher: { "@type": "Organization", name: "XMZF Studio", url: "https://xmzf.space/" },
		},
		{
			"@context": "https://schema.org", "@type": page === "home" ? "WebPage" : "AboutPage", "@id": `${canonical}#webpage`,
			name: title, url: canonical, description, inLanguage: lang, isPartOf: { "@id": websiteId },
		},
	];
	const openGraph = {
		"og:type": "website", "og:site_name": NAME, "og:url": canonical,
		"og:locale": lang === "zh-CN" ? "zh_CN" : "en_US",
		"og:title": title, "og:description": description, "og:image": image,
		"og:image:alt": NAME, "og:image:width": "512", "og:image:height": "512",
	};
	const meta = (attribute: "name" | "property", key: string, value: string) =>
		`<meta data-page-seo ${attribute}="${key}" content="${escapeHtml(value)}">`;
	return {
		title,
		markup: [
			`<link data-page-seo rel="canonical" href="${canonical}">`,
			meta("name", "description", description),
			...Object.entries(openGraph).map(([key, value]) => meta("property", key, value)),
			meta("name", "twitter:card", "summary"),
			meta("name", "twitter:title", title),
			meta("name", "twitter:description", description),
			meta("name", "twitter:image", image),
			`<script data-page-seo type="application/ld+json">${JSON.stringify(schema).replaceAll("<", "\\u003c")}</script>`,
		].join("\n"),
	};
}
