import { useState } from "preact/hooks";
import { Icon } from "./Icon.tsx";
import { Popover } from "./Popover.tsx";
import { sourceLabel } from "../format.ts";
import { prefs, useT } from "../prefs.ts";
import { useStore } from "../store.ts";
import { follow, navigate, searchHref, type SearchParams } from "../router.ts";
import type { SearchState } from "../search/session.ts";
import { SOURCES, TAB_IDS, WINDOWS, type SourceId, type TabId } from "../../src/search/sources.ts";

const TABS = ["ai", "all", "web", "news", "images", "videos", "scholar", "code"] as const;
const SORTS = ["best", "newest"] as const;

interface Props {
	params: SearchParams;
	/** Read for what the judge chose when the page left the choice open. */
	state: SearchState;
}

/**
 * The row under the search box: the tabs, and behind "tools" the time window,
 * the order, and which sources to ask.
 */
export function FilterBar({ params, state }: Props) {
	const t = useT();
	const lang = useStore(prefs, (preferences) => preferences.lang);
	const [tools, setTools] = useState(false);
	const window = state.intent?.window ?? params.window;
	const chosen = state.intent?.sources ?? params.sources;

	const change = (next: Partial<SearchParams>) => navigate(searchHref({ ...params, ...next }), { replace: true });

	const toggleSource = (id: SourceId) => {
		const set = new Set(chosen);
		if (set.has(id)) set.delete(id);
		else set.add(id);
		change({ sources: [...set], page: 1 });
	};

	// The "all" (and AI) tab offers every source; a tab only its own.
	const groups: readonly TabId[] = params.vertical === "all" || params.vertical === "ai" ? TAB_IDS : [params.vertical];

	return (
		<div class="filterbar">
			<div class="filterbar-row">
				<nav class="tabs" aria-label={t("app.name")}>
					{TABS.map((id) => {
						// A tab keeps the time window; sources belong to the tab they were chosen for.
						const selected = id === params.vertical;
						const href = searchHref({ q: params.q, vertical: id, window: params.window, sources: selected ? params.sources : [], sort: params.sort });
						return (
							<a {...follow(href)} key={id} class={`tab${selected ? " is-selected" : ""}`} aria-current={selected ? "page" : undefined}>
								{t(`tab.${id}`)}
							</a>
						);
					})}
				</nav>
				<button
					type="button"
					class={`chip chip-outline${tools ? " is-selected" : ""}`}
					aria-expanded={tools}
					aria-controls="tools"
					onClick={() => setTools((open) => !open)}
				>
					<Icon name="tune" size={18} />
					<span>{t("tools.open")}</span>
				</button>
			</div>
			{tools && (
				<div class="tools" id="tools">
					<div class="tool-group">
						<span class="tool-label">{t("tools.time")}</span>
						{WINDOWS.map((entry) => (
							<button
								key={entry.id}
								type="button"
								class={`chip${window === entry.id ? " is-selected" : ""}`}
								aria-pressed={window === entry.id}
								onClick={() => change({ window: entry.id, page: 1 })}
							>
								{t(`window.${entry.id}`)}
							</button>
						))}
					</div>
					<div class="tool-group">
						<span class="tool-label">{t("tools.sort")}</span>
						{SORTS.map((sort) => (
							<button
								key={sort}
								type="button"
								class={`chip${params.sort === sort ? " is-selected" : ""}`}
								aria-pressed={params.sort === sort}
								onClick={() => change({ sort })}
							>
								{t(`sort.${sort}`)}
							</button>
						))}
					</div>
					<div class="tool-group">
						<span class="tool-label">{t("tools.sources")}</span>
						<Popover
							label={t("tools.sources")}
							align="left"
							trigger={({ open, toggle, ref }) => (
								<button ref={ref} type="button" class="chip" aria-expanded={open} onClick={toggle}>
									<Icon name="public" size={18} />
									<span>{t("tools.sources.all")}</span>
									<Icon name="keyboard_arrow_down" size={18} />
								</button>
							)}
						>
							{() => (
								<div class="source-list">
									{groups.map((tab) => (
										<div class="source-group" key={tab}>
											<h3 class="source-heading">{t(`tab.${tab}`)}</h3>
											{SOURCES.filter((source) => source.vertical === tab).map((source) => {
												const on = chosen.includes(source.id);
												return (
													<button
														key={source.id}
														type="button"
														role="checkbox"
														aria-checked={on}
														class={`source${on ? " is-selected" : ""}`}
														onClick={() => toggleSource(source.id)}
													>
														<span class="source-check">{on && <Icon name="check" size={18} />}</span>
														<span>{sourceLabel(source.id, lang)}</span>
													</button>
												);
											})}
										</div>
									))}
								</div>
							)}
						</Popover>
					</div>
				</div>
			)}
		</div>
	);
}
