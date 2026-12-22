import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { AiIcon, Icon } from "./Icon.tsx";
import { sourceLabel } from "../format.ts";
import { prefs, useT } from "../prefs.ts";
import { useStore } from "../store.ts";
import { follow, navigate, searchHref, type SearchParams } from "../router.ts";
import type { SearchState } from "../search/session.ts";
import { SOURCES, TAB_IDS, WINDOWS, type SourceId, type TabId } from "../../src/search/sources.ts";
import { isCalendarDate } from "../../src/search/constraints.ts";

const TABS = ["ai", "all", "web", "news", "images", "videos", "scholar", "code"] as const;
const SORTS = ["best", "newest"] as const;
const SAFE_LEVELS = [0, 1, 2] as const;

interface Props {
	params: SearchParams;
	state: SearchState;
}

export function FilterBar({ params, state }: Props) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const tabs = useRef<HTMLElement>(null);
	const filtered = params.window !== "any" || params.sources.length > 0 || params.safe || params.from || params.to
		|| (params.vertical !== "ai" && params.sort === "newest");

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
						const href = selected ? searchHref(params) : searchHref({ ...params, vertical: id, page: 1, sources: [], conversationId: undefined });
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
	const [safe, setSafe] = useState(params.safe ?? 0);
	const [from, setFrom] = useState(params.from ?? "");
	const [to, setTo] = useState(params.to ?? "");
	const invalidDates = (from !== "" && !isCalendarDate(from)) || (to !== "" && !isCalendarDate(to)) || Boolean(from && to && from > to);
	const groups: readonly TabId[] = params.vertical === "all" || params.vertical === "ai" ? TAB_IDS : [params.vertical];

	useLayoutEffect(() => {
		dialog.current?.showModal();
	}, []);

	const toggleSource = (id: SourceId) => {
		setSources((current) => current.includes(id) ? current.filter((source) => source !== id) : [...current, id]);
	};

	const apply = () => {
		if (invalidDates) return;
		const changed = time !== params.window || sources.length !== params.sources.length || sources.some((id) => !params.sources.includes(id))
			|| safe !== (params.safe ?? 0) || from !== (params.from ?? "") || to !== (params.to ?? "");
		dialog.current?.close();
		if (changed || sort !== params.sort) {
			const next = changed
				? { ...params, window: time, sort, sources, safe, from: from || undefined, to: to || undefined, page: 1, conversationId: undefined }
				: { ...params, sort };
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
							<button key={id} type="button" class={`chip${!from && !to && time === id ? " is-selected" : ""}`} aria-pressed={!from && !to && time === id} onClick={() => {
								setTime(id);
								setFrom("");
								setTo("");
							}}>
								{t(`window.${id}`)}
							</button>
						))}
					</div>
					<div class="tool-group filter-dates">
						<label>{t("tools.date.from")}<input type="date" value={from} max={to || undefined} onInput={(event) => {
							setFrom(event.currentTarget.value);
							setTime("any");
						}} /></label>
						<label>{t("tools.date.to")}<input type="date" value={to} min={from || undefined} onInput={(event) => {
							setTo(event.currentTarget.value);
							setTime("any");
						}} /></label>
						{invalidDates && <p role="status">{t("tools.date.invalid")}</p>}
					</div>
					<h3>{t("tools.safe")}</h3>
					<div class="tool-group">
						{SAFE_LEVELS.map((level) => (
							<button type="button" key={level} class={`chip${safe === level ? " is-selected" : ""}`} aria-pressed={safe === level} onClick={() => setSafe(level)}>
								{t(`tools.safe.${level}`)}
							</button>
						))}
					</div>
					{safe > 0 && <p class="source-hint">{t("tools.safe.hint")}</p>}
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
							setSafe(0);
							setFrom("");
							setTo("");
						}}
					>
						{t("tools.reset")}
					</button>
					<button type="button" class="button button-filled" disabled={invalidDates} onClick={apply}>{t("tools.apply")}</button>
				</footer>
			</div>
		</dialog>
	);
}
