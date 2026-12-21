import { Icon } from "./Icon.tsx";
import { Popover } from "./Popover.tsx";
import { auth, currentPath, initialOf, loginHref, signOut } from "../auth.ts";
import { useT } from "../prefs.ts";
import { useStore } from "../store.ts";

/** The top-right account control: a Google-style sign-in pill or an avatar menu. */
export function AccountMenu() {
	const t = useT();
	const { loaded, user } = useStore(auth, (state) => state);
	if (!loaded) return <span class="account-placeholder" aria-hidden="true" />;
	if (!user) {
		return (
			<a class="account-signin" href={loginHref(currentPath())}>
				{t("auth.signIn")}
			</a>
		);
	}
	const label = user.name || user.email || "?";
	return (
		<Popover
			label={t("auth.account")}
			trigger={({ open, toggle, ref }) => (
				<button
					ref={ref}
					type="button"
					class={`account-avatar${open ? " is-open" : ""}`}
					aria-label={label}
					title={label}
					aria-expanded={open}
					onClick={toggle}
				>
					{initialOf(label)}
				</button>
			)}
		>
			{(close) => (
				<div class="account-menu">
					<div class="account-menu-head">
						<span class="account-avatar account-avatar-large" aria-hidden="true">
							{initialOf(label)}
						</span>
						<span class="account-menu-id">
							<span class="account-menu-name">{user.name}</span>
							{user.email && <span class="account-menu-email">{user.email}</span>}
						</span>
					</div>
					<p class="account-menu-note">{t("auth.provider")}</p>
					<button
						type="button"
						class="account-menu-signout"
						onClick={async () => {
							close();
							await signOut();
						}}
					>
						<Icon name="logout" size={18} />
						<span>{t("auth.signOut")}</span>
					</button>
				</div>
			)}
		</Popover>
	);
}
