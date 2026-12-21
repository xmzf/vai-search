import { useEffect, useId, useRef, useState } from "preact/hooks";
import { VERIFICATION_ACTION } from "../../src/api/search-protocol.ts";
import { useT } from "../prefs.ts";
import { finishVerification, verification, type PendingVerification } from "../search/verification.ts";
import { useStore } from "../store.ts";

interface Turnstile {
	render(container: HTMLElement, options: {
		sitekey: string;
		action: string;
		size: "flexible";
		"response-field": false;
		callback: (token: string) => void;
		"error-callback": () => void;
		"expired-callback": () => void;
		"timeout-callback": () => void;
	}): string;
	remove(id: string): void;
}

let client: Promise<Turnstile> | undefined;

function loadTurnstile(): Promise<Turnstile> {
	if (client) return client;
	client = new Promise<Turnstile>((resolve, reject) => {
		const script = document.createElement("script");
		script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
		script.async = true;
		const fail = () => {
			window.clearTimeout(timer);
			script.remove();
			reject(new Error("Turnstile could not be loaded"));
		};
		const timer = window.setTimeout(fail, 12_000);
		script.onerror = fail;
		script.onload = () => {
			const turnstile = (window as Window & { turnstile?: Turnstile }).turnstile;
			if (!turnstile) return fail();
			window.clearTimeout(timer);
			resolve(turnstile);
		};
		document.head.append(script);
	}).catch((error: unknown) => {
		client = undefined;
		throw error;
	});
	return client;
}

export function VerificationDialog() {
	const pending = useStore(verification, (value) => value);
	return pending ? <Challenge pending={pending} /> : null;
}

function Challenge({ pending }: { pending: PendingVerification }) {
	const t = useT();
	const title = useId();
	const description = useId();
	const dialog = useRef<HTMLDialogElement>(null);
	const widget = useRef<HTMLDivElement>(null);
	const [attempt, setAttempt] = useState(0);
	const [status, setStatus] = useState<"loading" | "ready" | "checking" | "error" | "limited">("loading");

	useEffect(() => {
		const element = dialog.current;
		element?.showModal();
		return () => element?.close();
	}, []);

	useEffect(() => {
		const controller = new AbortController();
		const { signal } = controller;
		let turnstile: Turnstile | undefined;
		let id: string | undefined;
		let submitted = false;
		const fail = () => {
			if (!submitted && !signal.aborted) setStatus("error");
		};
		const verify = async (token: string) => {
			if (submitted || signal.aborted) return;
			submitted = true;
			setStatus("checking");
			try {
				const response = await fetch("/api/verify", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ token }),
					signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
				});
				if (signal.aborted) return;
				if (response.status === 204) finishVerification(pending, true);
				else setStatus(response.status === 429 ? "limited" : "error");
			} catch {
				if (!signal.aborted) setStatus("error");
			}
		};
		setStatus("loading");
		loadTurnstile().then((loaded) => {
			if (signal.aborted || !widget.current) return;
			turnstile = loaded;
			setStatus("ready");
			id = loaded.render(widget.current, {
				sitekey: pending.siteKey,
				action: VERIFICATION_ACTION,
				size: "flexible",
				"response-field": false,
				callback: (token) => void verify(token),
				"error-callback": fail,
				"expired-callback": fail,
				"timeout-callback": fail,
			});
		}).catch(fail);
		return () => {
			controller.abort();
			if (id !== undefined) turnstile?.remove(id);
		};
	}, [pending, attempt]);

	return (
		<dialog
			ref={dialog}
			class="filters verification-dialog"
			aria-labelledby={title}
			aria-describedby={description}
			onCancel={(event) => {
				event.preventDefault();
				finishVerification(pending, false);
			}}
		>
			<div class="filters-content">
				<header><h2 id={title}>{t("verification.title")}</h2></header>
				<div class="filter-options">
					<p id={description}>{t("verification.description")}</p>
					<div ref={widget} hidden={status === "error" || status === "limited"} />
					<p role="status" class="verification-status">
						{status !== "ready" && t(`verification.${status}`)}
					</p>
				</div>
				<footer>
					<button type="button" class="button" onClick={() => finishVerification(pending, false)}>{t("verification.cancel")}</button>
					{(status === "error" || status === "limited") && (
						<button type="button" class="button button-filled" onClick={() => setAttempt((value) => value + 1)}>{t("status.retry")}</button>
					)}
				</footer>
			</div>
		</dialog>
	);
}
