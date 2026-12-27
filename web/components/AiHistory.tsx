import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { conversations, clearConversations, deleteConversation, historyChanges, historyEnabled, setHistoryEnabled } from "../search/ai-history.ts";
import { auth } from "../auth.ts";
import { prefs, useT } from "../prefs.ts";
import { follow, searchHref } from "../router.ts";
import { useStore } from "../store.ts";
import { Icon } from "./Icon.tsx";

export function AiHistory({ showIcon = false }: { showIcon?: boolean }) {
	const t = useT();
	const scope = useStore(auth, (state) => state.historyScope);
	const [open, setOpen] = useState(false);
	return (
		<>
			<button
				type="button"
				class="text-button"
				disabled={!scope}
				aria-haspopup="dialog"
				aria-expanded={open}
				onClick={() => setOpen(true)}
			>
				{showIcon && <Icon name="history" size={19} />}
				{t("ai.history.open")}
			</button>
			{open && scope && <HistoryDialog key={scope} scope={scope} onClose={() => setOpen(false)} />}
		</>
	);
}

function HistoryDialog({ scope, onClose }: { scope: string; onClose: () => void }) {
	const t = useT();
	const lang = useStore(prefs, (state) => state.lang);
	useStore(historyChanges, (version) => version);
	const dialog = useRef<HTMLDialogElement>(null);
	const [confirm, setConfirm] = useState(false);
	const [storageError, setStorageError] = useState(false);
	const recent = conversations(scope);
	const date = new Intl.DateTimeFormat(lang, { dateStyle: "medium" });
	const newChat = follow(searchHref({ q: "", vertical: "ai" }));

	useLayoutEffect(() => {
		dialog.current?.showModal();
	}, []);

	const update = async (action: () => Promise<void>) => {
		try {
			await action();
			setStorageError(false);
		} catch {
			setStorageError(true);
		}
	};

	return (
		<dialog ref={dialog} class="filters" aria-label={t("ai.history.open")} onClose={onClose}>
			<div class="filters-content">
				<header>
					<h2>{t("ai.history.open")}</h2>
					<button type="button" class="icon-button" aria-label={t("tools.close")} onClick={() => dialog.current?.close()}><Icon name="close" /></button>
				</header>
				<div class="filter-options">
					<p class="source-hint">{t("ai.history.local")}</p>
					<label class="source">
						<input type="checkbox" checked={historyEnabled(scope)} onChange={(event) => setStorageError(!setHistoryEnabled(scope, event.currentTarget.checked))} />
						{t("ai.history.save")}
					</label>
					{storageError && <p role="status">{t("ai.history.storageError")}</p>}
					{recent.length === 0 ? <p class="source-hint">{t("ai.history.empty")}</p> : (
						<ul class="ai-history-list">
							{recent.map(({ id, params, updatedAt }) => {
								const link = follow(searchHref({ ...params, conversationId: id }));
								return (
									<li key={id}>
										<a href={link.href} onClick={(event) => {
											link.onClick(event);
											if (event.defaultPrevented) dialog.current?.close();
										}}>
											<span>{params.q}</span>
											<time dateTime={new Date(updatedAt).toISOString()}>{date.format(updatedAt)}</time>
										</a>
										<button type="button" class="text-button" onClick={() => void update(() => deleteConversation(scope, id))}>{t("ai.history.delete")}</button>
									</li>
								);
							})}
						</ul>
					)}
				</div>
				<footer>
					{recent.length > 0 && <button type="button" class="text-button" onClick={() => {
						if (confirm) void update(() => clearConversations(scope));
						setConfirm(!confirm);
					}}>{t(confirm ? "ai.history.confirm" : "ai.history.clear")}</button>}
					<a href={newChat.href} class="button button-filled" onClick={(event) => {
						newChat.onClick(event);
						if (event.defaultPrevented) dialog.current?.close();
					}}>{t("ai.history.new")}</a>
				</footer>
			</div>
		</dialog>
	);
}
