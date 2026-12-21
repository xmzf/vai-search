import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { AiIcon, Icon } from "./Icon.tsx";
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
	state: SearchState;
}

export function FilterBar({ params, state }: Props) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const tabs = useRef<HTMLElement>(null);
	const filtered = params.window !== "any" || params.sources.length > 0 || (params.vertical !== "ai" && params.sort === "newest");

	useLayoutEffect(() => {
		const row = tabs.current;
		const current = row?.querySelector<HTMLElement>('[aria-current="page"]');
		if (!row || !current) return;
		// Move only the horizontal strip. The page may be restoring its scroll position.
		row.scrollLeft = current.offsetLeft - (row.clientWidth - current.offsetWidth) / 2;
	}, [params.vertical, t]);

	return (
		<div class="filterbar">
			<div class="filterbar-row">
				<nav ref={tabs} class="tabs" aria-label={t("search.category")}>
					{TABS.map((id) => {
						const selected = id === params.vertical;
						const href = selected ? searchHref(params) : searchHref({ q: params.q, vertical: id, window: params.window, sort: params.sort });
						return (
							<a {...follow(href)} key={id} class={`tab${selected ? " is-selected" : ""}`} aria-current={selected ? "page" : undefined}>
								{id === "ai" && <AiIcon />}
								{t(`tab.${id}`)}
							</a>
						);
					})}
				</nav>
				<button
					type="button"
					class={`filter-toggle${filtered ? " is-filtered" : ""}`}
					aria-label={t("tools.open")}
					aria-haspopup="dialog"
					aria-expanded={open}
					onClick={() => setOpen(true)}
				>
					<Icon name="tune" size={20} />
					<span>{t("tools.open")}</span>
				</button>
			</div>
			{open && <Filters params={params} state={state} onClose={() => setOpen(false)} />}
		</div>
	);
}

/** Edit locally so a batch of filter changes costs a single search. */
function Filters({ params, state, onClose }: Props & { onClose: () => void }) {
	const dialog = useRef<HTMLDialogElement>(null);
	const t = useT();
	const lang = useStore(prefs, (preferences) => preferences.lang);
	const [time, setTime] = useState(params.window);
	const [sort, setSort] = useState(params.sort);
	const [sources, setSources] = useState(params.sources);
	const groups: readonly TabId[] = params.vertical === "all" || params.vertical === "ai" ? TAB_IDS : [params.vertical];

	useLayoutEffect(() => {
		dialog.current?.showModal();
	}, []);

	const toggleSource = (id: SourceId) => {
		setSources((current) => current.includes(id) ? current.filter((source) => source !== id) : [...current, id]);
	};

	const apply = () => {
		const changed = time !== params.window || sources.length !== params.sources.length || sources.some((id) => !params.sources.includes(id));
		dialog.current?.close();
		if (changed || sort !== params.sort) {
			const next = changed ? { ...params, window: time, sort, sources, page: 1 } : { ...params, sort };
			navigate(searchHref(next), { replace: true });
		}
	};

	return (
		<dialog
			ref={dialog}
			class="filters"
			aria-label={t("tools.open")}
			onClose={onClose}
			onClick={(event) => {
				if (event.target === event.currentTarget) dialog.current?.close();
			}}
		>
			<div class="filters-content">
				<header>
					<h2>{t("tools.open")}</h2>
					<button type="button" class="icon-button" aria-label={t("tools.close")} onClick={() => dialog.current?.close()}>
						<Icon name="close" />
					</button>
				</header>
				<div class="filter-options">
					<h3>{t("tools.time")}</h3>
					<div class="tool-group">
						{WINDOWS.map(({ id }) => (
							<button key={id} type="button" class={`chip${time === id ? " is-selected" : ""}`} aria-pressed={time === id} onClick={() => setTime(id)}>
								{t(`window.${id}`)}
							</button>
						))}
					</div>
					{params.vertical !== "ai" && (
						<>
							<h3>{t("tools.sort")}</h3>
							<div class="tool-group">
								{SORTS.map((id) => (
									<button type="button" key={id} class={`chip${sort === id ? " is-selected" : ""}`} aria-pressed={sort === id} onClick={() => setSort(id)}>
										{t(`sort.${id}`)}
									</button>
								))}
							</div>
						</>
					)}
					<details class="source-list" open={params.sources.length > 0}>
						<summary>
							{t("tools.sources")}
							<span>{sources.length ? t("tools.selected", { n: sources.length }) : t("tools.auto")}</span>
							<Icon name="keyboard_arrow_down" size={20} />
						</summary>
						{!params.sources.length && state.intent && (
							<p class="source-hint">{t("tools.current", { names: state.intent.sources.map((id) => sourceLabel(id, lang)).join(", ") })}</p>
						)}
						{groups.map((tab) => (
							<div class="source-group" key={tab}>
								<h3>{t(`tab.${tab}`)}</h3>
								{SOURCES.filter((source) => source.vertical === tab).map(({ id }) => (
									<label class="source" key={id}>
										<input type="checkbox" checked={sources.includes(id)} onChange={() => toggleSource(id)} />
										{sourceLabel(id, lang)}
									</label>
								))}
							</div>
						))}
					</details>
				</div>
				<footer>
					<button
						type="button"
						class="text-button"
						onClick={() => {
							setTime("any");
							setSort("best");
							setSources([]);
						}}
					>
						{t("tools.reset")}
					</button>
					<button type="button" class="button button-filled" onClick={apply}>{t("tools.apply")}</button>
				</footer>
			</div>
		</dialog>
	);
}
