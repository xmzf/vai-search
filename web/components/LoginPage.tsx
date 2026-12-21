import { Icon } from "./Icon.tsx";
import { Wordmark } from "./Wordmark.tsx";
import { auth, initialOf, loginHref, signOut } from "../auth.ts";
import { useT } from "../prefs.ts";
import { useStore } from "../store.ts";
import { follow } from "../router.ts";

/** A Google-style sign-in card: centered, quiet, one account provider. */
export function LoginPage() {
	const t = useT();
	const { loaded, user } = useStore(auth, (state) => state);
	const params = new URLSearchParams(window.location.search);
	const requested = params.get("next");
	const next = requested && requested.startsWith("/") && !requested.startsWith("//") && !requested.includes("\\") ? requested : "/";
	const error = params.get("error");
	const label = user ? user.name || user.email || "?" : "?";

	return (
		<div class="login-page">
			<header class="login-top">
				<a {...follow("/")} class="login-brand" aria-label={t("app.name")}>
					<Wordmark />
				</a>
			</header>
			<main class="login-main">
				<section class="login-card" aria-labelledby="login-title">
					{!loaded ? (
						<p class="login-loading" role="status">
							{t("auth.loading")}
						</p>
					) : user ? (
						<>
							<h1 id="login-title" class="login-title">
								{t("auth.signedInTitle")}
							</h1>
							<div class="login-account">
								<span class="account-avatar account-avatar-large" aria-hidden="true">
									{initialOf(label)}
								</span>
								<span class="login-account-text">
									<span class="login-account-name">{user.name}</span>
									{user.email && <span class="login-account-email">{user.email}</span>}
								</span>
							</div>
							<div class="login-actions">
								<button
									type="button"
									class="text-button login-signout"
									onClick={async () => {
										await signOut();
									}}
								>
									<Icon name="logout" size={18} />
									<span>{t("auth.signOut")}</span>
								</button>
								<a {...follow(next)} class="button button-filled login-continue">
									{t("auth.continue")}
								</a>
							</div>
						</>
					) : (
						<>
							<h1 id="login-title" class="login-title">
								{t("auth.title")}
							</h1>
							<p class="login-subtitle">{t("auth.subtitle")}</p>
							{error && (
								<p class="login-error" role="alert">
									{t("auth.error")}
								</p>
							)}
							<a class="login-provider" href={loginHref(next)}>
								<Icon name="account_circle" size={22} />
								<span>{t("auth.withRengine")}</span>
							</a>
							<p class="login-note">{t("auth.note")}</p>
						</>
					)}
					<div class="login-footer-links">
						<a {...follow("/")} class="text-button">
							{t("auth.back")}
						</a>
						<a {...follow("/about")} class="text-button">
							{t("footer.about")}
						</a>
					</div>
				</section>
			</main>
		</div>
	);
}
