import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { TargetedInputEvent, TargetedKeyboardEvent } from "preact";
import { AiIcon, Icon } from "./Icon.tsx";
import { prefs, useT } from "../prefs.ts";
import { navigate, searchHref, type SearchParams } from "../router.ts";
import { suggestionUrl, watchSuggestions } from "../search/suggestions.ts";
import { useStore } from "../store.ts";

const SHORTCUTS = [
	["all", "public"],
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
	const key = composing ? undefined : suggestionUrl(value, lang);
	const suggestions = key && matches?.key === key ? matches.list : [];
	const expanded = open && suggestions.length > 0;
	const selected = expanded ? suggestions[active] : undefined;

	const toggleMode = (choice: SearchParams["vertical"]) => {
		setMode((current) => current === choice ? "all" : choice);
		setActive(-1);
		input.current?.focus();
	};

	useLayoutEffect(() => {
		setValue(query);
		setActive(-1);
	}, [query]);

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

	useLayoutEffect(() => {
		setActive(-1);
	}, [key]);

	// Cancel before the next paint, including when composition starts or focus leaves.
	useLayoutEffect(() => {
		if (!open || !key) return;
		setMatches(undefined);
		return watchSuggestions(key, (list) => setMatches({ key, list }));
	}, [key, open]);

	useEffect(() => {
		if (selected !== undefined) {
			document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
		}
	}, [active, selected, listId]);

	useEffect(() => {
		if (!open) return;
		const onPointerDown = (event: PointerEvent) => {
			if (!form.current?.contains(event.target as Node)) {
				setOpen(false);
				setActive(-1);
			}
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [open]);

	const onKeyDown = (event: TargetedKeyboardEvent<HTMLInputElement>) => {
		if (event.isComposing || composing) return;
		// Safari can finish composition before dispatching the confirming Enter.
		if (event.keyCode === 229) {
			if (event.key === "Enter") event.preventDefault();
			return;
		}
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			if (!open && key) setOpen(true);
			if (suggestions.length === 0) return;
			event.preventDefault();
			const step = event.key === "ArrowDown" ? 1 : -1;
			setActive((current) => {
				if (current < 0) return step > 0 ? 0 : suggestions.length - 1;
				return (current + step + suggestions.length) % suggestions.length;
			});
		} else if (event.key === "Escape" || event.key === "Tab") {
			setOpen(false);
			setActive(-1);
			if (event.key === "Escape" && !expanded) event.currentTarget.blur();
		} else if (event.key === "Enter" && selected !== undefined) {
			// With a suggestion highlighted, Enter takes that one.
			event.preventDefault();
			setValue(selected);
			search(selected);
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
					id={home ? `${listId}-input` : undefined}
					aria-keyshortcuts={home ? "/" : undefined}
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
					aria-activedescendant={selected !== undefined ? `${listId}-${active}` : undefined}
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
				{home && !value && (
					<label class="searchbox-key" htmlFor={`${listId}-input`} title={t("search.hint")} aria-hidden="true">
						<kbd>/</kbd>
					</label>
				)}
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
