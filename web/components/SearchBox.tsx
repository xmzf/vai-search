import { useEffect, useId, useRef, useState } from "preact/hooks";
import type { TargetedInputEvent, TargetedKeyboardEvent } from "preact";
import { AiIcon, Icon } from "./Icon.tsx";
import { prefs, useT } from "../prefs.ts";
import { navigate, searchHref, type SearchParams } from "../router.ts";
import { useStore } from "../store.ts";

const SHORTCUTS = [
	["images", "image"],
	["videos", "movie"],
	["news", "news"],
	["scholar", "school"],
	["code", "code"],
] as const;

interface Props {
	size: "large" | "small";
	/** What the box shows; it follows this whenever the page changes it. */
	query: string;
	/** Carried over into every search made from this box. */
	scope?: Pick<SearchParams, "vertical" | "window" | "sources" | "safe" | "from" | "to">;
	initialMode?: SearchParams["vertical"];
}

/** Suggestions move slowly, and every keystroke would otherwise be a request. */
const cache = new Map<string, string[]>();
const DEBOUNCE_MS = 120;
const MAX_SUGGESTIONS = 8;

export function SearchBox({ size, query, scope, initialMode = "all" }: Props) {
	const t = useT();
	const lang = useStore(prefs, (state) => state.lang);
	const [value, setValue] = useState(query);
	const [mode, setMode] = useState<SearchParams["vertical"]>(initialMode);
	const [matches, setMatches] = useState<{ key: string; list: string[] }>();
	const [composing, setComposing] = useState(false);
	const [open, setOpen] = useState(false);
	const [active, setActive] = useState(-1);
	const input = useRef<HTMLInputElement>(null);
	const form = useRef<HTMLFormElement>(null);
	const listId = useId();
	const home = size === "large";
	const vertical = scope?.vertical ?? mode;
	const placeholder = vertical === "ai" ? t("search.ai")
		: vertical === "all" ? t("search.placeholder")
		: t("search.scope", { category: t(`tab.${vertical}`) });
	const key = `${lang}|${value.trim()}`;
	const suggestions = !composing && matches?.key === key ? matches.list : [];
	const expanded = open && suggestions.length > 0;

	const toggleMode = (choice: SearchParams["vertical"]) => {
		setMode((current) => current === choice ? "all" : choice);
		setActive(-1);
		input.current?.focus();
	};

	useEffect(() => setValue(query), [query]);

	const search = (text: string) => {
		const q = text.trim();
		if (q.length === 0) {
			input.current?.focus();
			return;
		}
		setOpen(false);
		setActive(-1);
		input.current?.blur();
		navigate(searchHref({ q, vertical, ...scope }));
	};

	// Suggestions follow the typed text; an answer to older text is dropped on the way.
	useEffect(() => {
		const q = value.trim();
		if (!open || composing || !q) return;
		const cached = cache.get(key);
		if (cached) {
			setMatches({ key, list: cached });
			return;
		}
		const controller = new AbortController();
		const timer = window.setTimeout(async () => {
			try {
				const response = await fetch(`/api/suggest?q=${encodeURIComponent(q)}&lang=${lang}`, { signal: controller.signal });
				if (!response.ok) return;
				const body = (await response.json()) as { suggestions?: unknown };
				const list = Array.isArray(body.suggestions)
					? body.suggestions.filter((entry): entry is string => typeof entry === "string").slice(0, MAX_SUGGESTIONS)
					: [];
				if (controller.signal.aborted) return;
				cache.set(key, list);
				setMatches({ key, list });
			} catch {
				// Suggestions are a nicety; the search works without them.
			}
		}, DEBOUNCE_MS);
		return () => {
			window.clearTimeout(timer);
			controller.abort();
		};
	}, [value, open, lang, composing, key]);

	useEffect(() => {
		if (expanded && active >= 0) {
			document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
		}
	}, [active, expanded, listId]);

	useEffect(() => {
		const onPointerDown = (event: PointerEvent) => {
			if (!form.current?.contains(event.target as Node)) {
				setOpen(false);
				setActive(-1);
			}
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, []);

	const onKeyDown = (event: TargetedKeyboardEvent<HTMLInputElement>) => {
		if (event.isComposing || composing) return;
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			if (suggestions.length === 0) return;
			event.preventDefault();
			setOpen(true);
			const step = event.key === "ArrowDown" ? 1 : -1;
			setActive((current) => {
				if (current < 0) return step > 0 ? 0 : suggestions.length - 1;
				return (current + step + suggestions.length) % suggestions.length;
			});
		} else if (event.key === "Escape") {
			setOpen(false);
			setActive(-1);
			if (!expanded) event.currentTarget.blur();
		} else if (event.key === "Enter" && open && suggestions[active] !== undefined) {
			// With a suggestion highlighted, Enter takes that one.
			event.preventDefault();
			setValue(suggestions[active]!);
			search(suggestions[active]!);
		}
	};

	return (
		<form
			ref={form}
			class={`searchbox searchbox-${size}${open ? " is-editing" : ""}`}
			role="search"
			onFocusOut={(event) => {
				if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
					setOpen(false);
					setActive(-1);
				}
			}}
			onSubmit={(event) => {
				event.preventDefault();
				if (!composing) search(value);
			}}
		>
			<div class={`searchbox-field${expanded ? " is-expanded" : ""}`}>
				{home && <Icon name="search" className="searchbox-leading" />}
				<input
					ref={input}
					type="text"
					inputmode="search"
					enterkeyhint="search"
					autocomplete="off"
					autocapitalize="off"
					spellcheck={false}
					maxLength={300}
					placeholder={placeholder}
					onCompositionStart={() => setComposing(true)}
					onCompositionEnd={(event) => {
						setValue(event.currentTarget.value);
						setComposing(false);
					}}
					aria-label={vertical === "all" ? t("search.label") : placeholder}
					role="combobox"
					aria-expanded={expanded}
					aria-controls={expanded ? listId : undefined}
					aria-autocomplete="list"
					aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
					value={value}
					onInput={(event: TargetedInputEvent<HTMLInputElement>) => {
						setActive(-1);
						setValue(event.currentTarget.value);
						setOpen(true);
					}}
					onFocus={() => setOpen(true)}
					onClick={() => setOpen(true)}
					onKeyDown={onKeyDown}
				/>
				{value.length > 0 && (
					<button
						type="button"
						class="icon-button searchbox-clear"
						aria-label={t("search.clear")}
						title={t("search.clear")}
						onClick={() => {
							setActive(-1);
							setValue("");
							setOpen(true);
							input.current?.focus();
						}}
					>
						<Icon name="close" size={20} />
					</button>
				)}
				{home && (
					<button
						type="button"
						class="searchbox-ai"
						title={t("tab.ai")}
						aria-label={t("tab.ai")}
						aria-pressed={mode === "ai"}
						onClick={() => toggleMode("ai")}
					>
						<AiIcon />
						<span>{t("tab.ai")}</span>
					</button>
				)}
				<button type="submit" class="icon-button searchbox-submit" aria-label={t("search.label")} title={t("search.label")}>
					<Icon name={home ? "arrow_forward" : "search"} />
				</button>
			</div>
			{home && (
				<div class="shortcuts" role="group" aria-label={t("search.category")}>
					{SHORTCUTS.map(([id, icon]) => (
						<button key={id} type="button" class="shortcut" aria-pressed={mode === id} onClick={() => toggleMode(id)}>
							<Icon name={icon} size={20} />
							{t(`tab.${id}`)}
						</button>
					))}
				</div>
			)}
			{expanded && (
				<ul id={listId} class="searchbox-suggestions" role="listbox" aria-label={t("search.suggestions")}>
					{suggestions.map((suggestion, index) => (
						<li
							key={suggestion}
							id={`${listId}-${index}`}
							role="option"
							aria-selected={index === active}
							class={`suggestion${index === active ? " is-active" : ""}`}
							onMouseDown={(event) => event.preventDefault()}
							onClick={() => {
								setValue(suggestion);
								search(suggestion);
							}}
						>
							<Icon name="search" size={18} />
							<span>{suggestion}</span>
							<Icon name="north_east" size={16} />
						</li>
					))}
				</ul>
			)}
		</form>
	);
}
