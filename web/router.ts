/**
 * The address bar is the state: `/search?q=…&v=…&w=…&s=…&p=…&o=…` can be
 * bookmarked, shared and reloaded, and the back button works for free.
 */
import type { TargetedMouseEvent } from "preact";
import { isSourceId, isTabId, isWindowId, type SourceId, type VerticalId, type WindowId } from "../src/search/sources.ts";
import type { SortMode } from "../src/search/rank.ts";
import { createStore } from "./store.ts";

export interface SearchParams {
	q: string;
	/** `ai` is the AI tab (a full written answer); `all` lets the judge choose sources. */
	vertical: VerticalId | "ai";
	/** `any` lets the judge decide. */
	window: WindowId;
	/** Empty lets the judge or the tab decide. */
	sources: SourceId[];
	page: number;
	sort: SortMode;
}

export type Route = { name: "home" } | { name: "about" } | { name: "login" } | { name: "search"; params: SearchParams };

const MAX_PAGE = 5;

function parseRoute(): Route {
	const { pathname, search } = window.location;
	if (pathname === "/about" || pathname.startsWith("/about/")) return { name: "about" };
	if (pathname === "/login" || pathname.startsWith("/login/")) return { name: "login" };
	if (pathname !== "/search") return { name: "home" };

	const params = new URLSearchParams(search);
	const vertical = params.get("v") ?? "all";
	const windowParam = params.get("w");
	const sort = params.get("o");
	return {
		name: "search",
		params: {
			q: (params.get("q") ?? "").trim().slice(0, 300),
			vertical: vertical === "all" || vertical === "ai" || isTabId(vertical) ? vertical : "all",
			window: windowParam && isWindowId(windowParam) ? windowParam : "any",
			sources: [
				...new Set(
					(params.get("s") ?? "")
						.split(",")
						.flatMap((id) => (isSourceId(id) ? [id] : [])),
				),
			],
			page: Math.min(MAX_PAGE, Math.max(1, Number.parseInt(params.get("p") ?? "1", 10) || 1)),
			sort: sort === "newest" ? "newest" : "best",
		},
	};
}

/** The address of a search; what is left out takes its default. */
export function searchHref(params: Partial<SearchParams> & { q: string }): string {
	const query = new URLSearchParams({ q: params.q });
	if (params.vertical && params.vertical !== "all") query.set("v", params.vertical);
	if (params.window && params.window !== "any") query.set("w", params.window);
	if (params.sources && params.sources.length > 0) query.set("s", params.sources.join(","));
	if (params.page && params.page > 1) query.set("p", String(params.page));
	if (params.sort === "newest") query.set("o", "newest");
	return `/search?${query}`;
}

/** What identifies a search to the server: everything but the sort order. */
export function searchKey(params: SearchParams): string {
	return searchHref({ q: params.q, vertical: params.vertical, window: params.window, sources: params.sources, page: params.page });
}

export const route = createStore<Route>(parseRoute());

/** Goes to an address inside the app without reloading the page. */
export function navigate(href: string, { replace = false }: { replace?: boolean } = {}): void {
	window.history[replace ? "replaceState" : "pushState"](null, "", href);
	route.set(parseRoute());
	window.scrollTo(0, 0);
}

window.addEventListener("popstate", () => route.set(parseRoute()));

/** Spread on an internal link: a plain click navigates in-app, a modified click keeps its usual meaning. */
export function follow(href: string) {
	return {
		href,
		onClick(event: TargetedMouseEvent<HTMLAnchorElement>) {
			if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
			event.preventDefault();
			navigate(href);
		},
	};
}
