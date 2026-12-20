import { useEffect, useId, useRef, useState } from "preact/hooks";
import type { TargetedInputEvent, TargetedKeyboardEvent } from "preact";
import { Icon } from "./Icon.tsx";
import { prefs, useT } from "../prefs.ts";
import { navigate, searchHref, type SearchParams } from "../router.ts";
import { useStore } from "../store.ts";

interface Props {
	size: "large" | "small";
	/** What the box shows; it follows this whenever the page changes it. */
	query: string;
	/** Carried over into every search made from this box. */
	scope?: Pick<SearchParams, "vertical" | "window" | "sources">;
	/** A round submit button inside the box, for touch keyboards where Enter is not obvious. */
	submit?: boolean;
}

/** Suggestions move slowly, and every keystroke would otherwise be a request. */
const cache = new Map<string, string[]>();
const DEBOUNCE_MS = 120;
const MAX_SUGGESTIONS = 8;

export function SearchBox({ size, query, scope, submit = false }: Props) {
	const t = useT();
	const lang = useStore(prefs, (state) => state.lang);
	const [value, setValue] = useState(query);
	const [suggestions, setSuggestions] = useState<string[]>([]);
	const [open, setOpen] = useState(false);
	const [active, setActive] = useState(-1);
	const input = useRef<HTMLInputElement>(null);
	const form = useRef<HTMLFormElement>(null);
	const listId = useId();

	useEffect(() => setValue(query), [query]);

	const search = (text: string) => {
		const q = text.trim();
		if (q.length === 0) {
			input.current?.focus();
			return;
		}
		setOpen(false);
		navigate(searchHref({ q, ...scope }));
	};

	// Suggestions follow the typed text; an answer to older text is dropped on the way.
	useEffect(() => {
		const q = value.trim();
		if (!open || q.length === 0) {
			setSuggestions([]);
			return;
		}
		const cached = cache.get(`${lang}|${q}`);
		if (cached) {
			setSuggestions(cached);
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
				cache.set(`${lang}|${q}`, list);
				setSuggestions(list);
				setActive(-1);
			} catch {
				// Suggestions are a nicety; the search works without them.
			}
		}, DEBOUNCE_MS);
		return () => {
			window.clearTimeout(timer);
			controller.abort();
		};
	}, [value, open, lang]);

	useEffect(() => {
		const onPointerDown = (event: PointerEvent) => {
			if (!form.current?.contains(event.target as Node)) setOpen(false);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, []);

	const onKeyDown = (event: TargetedKeyboardEvent<HTMLInputElement>) => {
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			if (suggestions.length === 0) return;
			event.preventDefault();
			setOpen(true);
			const step = event.key === "ArrowDown" ? 1 : -1;
			setActive((current) => (current + step + suggestions.length) % suggestions.length);
		} else if (event.key === "Escape") {
			setOpen(false);
			event.currentTarget.blur();
		} else if (event.key === "Enter" && open && suggestions[active] !== undefined) {
			// With a suggestion highlighted, Enter takes that one.
			event.preventDefault();
			setValue(suggestions[active]!);
			search(suggestions[active]!);
		}
	};

	const expanded = open && suggestions.length > 0;
	return (
		<form
			ref={form}
			class={`searchbox searchbox-${size}`}
			role="search"
			onSubmit={(event) => {
				event.preventDefault();
				search(value);
			}}
		>
			<div class={`searchbox-field${expanded ? " is-expanded" : ""}`}>
				<Icon name="search" className="searchbox-leading" />
				<input
					ref={input}
					type="text"
					inputmode="search"
					enterkeyhint="search"
					autocomplete="off"
					autocapitalize="off"
					spellcheck={false}
					placeholder={t("search.placeholder")}
					aria-label={t("search.label")}
					role="combobox"
					aria-expanded={expanded}
					aria-controls={expanded ? listId : undefined}
					aria-autocomplete="list"
					aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
					value={value}
					onInput={(event: TargetedInputEvent<HTMLInputElement>) => {
						setValue(event.currentTarget.value);
						setOpen(true);
					}}
					onFocus={() => setOpen(true)}
					onKeyDown={onKeyDown}
				/>
				{value.length > 0 && (
					<button
						type="button"
						class="icon-button searchbox-clear"
						aria-label={t("search.clear")}
						title={t("search.clear")}
						onClick={() => {
							setValue("");
							setOpen(false);
							input.current?.focus();
						}}
					>
						<Icon name="close" size={20} />
					</button>
				)}
				{submit && (
					<button type="submit" class="searchbox-submit" aria-label={t("search.button")} title={t("search.button")}>
						<Icon name="arrow_forward" size={22} />
					</button>
				)}
			</div>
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
						</li>
					))}
				</ul>
			)}
		</form>
	);
}
