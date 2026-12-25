import assert from "node:assert/strict";
import { test } from "node:test";
import { groupSites, isHomePage, sitelinkTitle, siteOf } from "../web/search/sitelinks.ts";
import { row } from "./helpers.ts";

const page = (id: string, url: string, title = id): ReturnType<typeof row> => row({ id, url, title, snippet: `${id} snippet` });

test("a site is named by what readers type, with country second levels kept whole", () => {
	assert.equal(siteOf("https://www.un.org/zh/"), "un.org");
	assert.equal(siteOf("https://news.bbc.co.uk/stories/1"), "bbc.co.uk");
	assert.equal(siteOf("https://www.example.com.cn/a/b"), "example.com.cn");
	assert.equal(siteOf("https://developer.mozilla.org/en-US/docs/Web"), "mozilla.org");
	assert.equal(siteOf("https://example.com"), "example.com");
});

test("a front page is a site's own address, or one language's", () => {
	assert.equal(isHomePage("https://www.un.org/zh/"), true);
	assert.equal(isHomePage("https://developers.cloudflare.com/durable-objects/"), true);
	assert.equal(isHomePage("https://example.com"), true);
	assert.equal(isHomePage("https://example.com/index.html"), true);
	assert.equal(isHomePage("https://example.com/en-us"), true);
	assert.equal(isHomePage("https://example.com/about"), true);
	assert.equal(isHomePage("https://example.com/docs/getting-started"), false);
	assert.equal(isHomePage("https://example.com/?page=2"), false);
	assert.equal(isHomePage("https://news.ycombinator.com/item?id=1"), false);
	assert.equal(isHomePage("https://example.com/posts/12345"), false);
});

test("a page listed under its site loses the site's name, and nothing else", () => {
	assert.equal(sitelinkTitle("会员国 | 联合国", "un.org", "联合国 | 欢迎访问联合国"), "会员国");
	assert.equal(sitelinkTitle("会员国 | 联合国", "un.org", "联合国官方网站"), "会员国");
	// A home page in English says nothing about a Chinese site name.
	assert.equal(sitelinkTitle("会员国 | 联合国", "un.org", "Welcome to the United Nations"), "会员国 | 联合国");
	assert.equal(sitelinkTitle("Cloudflare Docs - 首页", "cloudflare.com", "Cloudflare"), "Cloudflare Docs");
	assert.equal(sitelinkTitle("Rate Limiting · Cloudflare Workers docs", "developers.cloudflare.com", "Cloudflare Developers"), "Rate Limiting");
	assert.equal(sitelinkTitle("Durable Objects - An Overview", "example.com", "Example Developers"), "Durable Objects - An Overview");
	assert.equal(sitelinkTitle("Introduction to the API - Under the hood", "un.org", "Example"), "Introduction to the API - Under the hood");
});

test("a home page with enough pages from its site carries site links; everything else stays a row", () => {
	const items = [
		page("home", "https://www.un.org/zh/", "联合国"),
		page("members", "https://www.un.org/zh/about-us/member-states", "会员国 | 联合国"),
		page("sub", "https://news.un.org/zh/news", "联合国新闻"),
		page("history", "https://www.un.org/zh/history", "联合国历史"),
		page("wiki", "https://zh.wikipedia.org/wiki/%E8%81%94%E5%90%88%E5%9B%BD", "联合国 - 维基百科"),
		page("same", "https://www.un.org/zh/about-us/member-states?utm_source=x", "会员国（重复地址）"),
		page("fourth", "https://www.un.org/zh/overview", "联合国概览"),
		page("fifth", "https://www.un.org/zh/other", "其它"),
	];
	const placed = groupSites(items);
	assert.deepEqual(
		[...placed.groups.keys()],
		["home"],
	);
	const group = placed.groups.get("home")!;
	assert.equal(group.site, "un.org");
	assert.deepEqual(
		group.links.map((link) => [link.title, link.url]),
		[
			["会员国", "https://www.un.org/zh/about-us/member-states"],
			["联合国新闻", "https://news.un.org/zh/news"],
			["联合国历史", "https://www.un.org/zh/history"],
			["联合国概览", "https://www.un.org/zh/overview"],
		],
	);
	// The home page stays a row, the other site's page stays, and the page past the fourth link stays too.
	assert.deepEqual(
		placed.rows.map((item) => item.id),
		["home", "wiki", "fifth"],
	);
});

test("no site links without a home page, with too few pages, or on a platform where each page is someone else's", () => {
	const deep = [page("a", "https://example.com/docs/a"), page("b", "https://example.com/docs/b"), page("c", "https://example.com/docs/c"), page("d", "https://example.com/docs/d")];
	assert.equal(groupSites(deep).groups.size, 0);

	const few = [page("home", "https://example.com/"), page("a", "https://example.com/a"), page("b", "https://en.example.com/"), page("c", "https://other.dev/x")];
	assert.equal(groupSites(few).groups.size, 0);

	const repos = [page("user", "https://github.com/ghost", "ghost (GitHub)"), page("a", "https://github.com/ghost/a"), page("b", "https://github.com/ghost/b"), page("c", "https://github.com/ghost/c")];
	assert.equal(groupSites(repos).groups.size, 0);
	assert.deepEqual(groupSites(repos).rows.map((item) => item.id), ["user", "a", "b", "c"]);
});
