import { useEffect, useState } from "preact/hooks";

const HOLIDAY_THEMES_ENABLED = true;

// Beijing time. Keep the windows in chronological order and make each end exclusive.
const HOLIDAYS = [
	{
		id: "christmas",
		wallpaper: "/bg-holiday-christmas-2026.webp",
		startsAt: Date.parse("2026-12-24T00:00:00+08:00"),
		endsAt: Date.parse("2026-12-27T00:00:00+08:00"),
	},
	{
		id: "new-year",
		wallpaper: "/bg-holiday-new-year-2027.webp",
		startsAt: Date.parse("2026-12-31T00:00:00+08:00"),
		endsAt: Date.parse("2027-01-03T00:00:00+08:00"),
	},
] as const;

export function homeHolidayAt(now: number) {
	const next = HOLIDAYS.find(({ endsAt }) => now < endsAt);
	if (!next) return { theme: undefined, nextChange: undefined };
	if (now < next.startsAt) return { theme: undefined, nextChange: next.startsAt };
	return { theme: next, nextChange: next.endsAt };
}

/** Recheck at the next boundary and when an open homepage is restored. */
export function useHomeHoliday() {
	const [theme, setTheme] = useState(() => HOLIDAY_THEMES_ENABLED ? homeHolidayAt(Date.now()).theme : undefined);

	useEffect(() => {
		if (!HOLIDAY_THEMES_ENABLED) return;
		let timer: number | undefined;
		const refresh = () => {
			window.clearTimeout(timer);
			const now = Date.now();
			const { theme, nextChange } = homeHolidayAt(now);
			setTheme(theme);
			if (nextChange !== undefined) {
				// Browsers limit a single timeout to a signed 32-bit delay.
				timer = window.setTimeout(refresh, Math.min(nextChange - now, 2_147_483_647));
			}
		};
		refresh();
		window.addEventListener("pageshow", refresh);
		document.addEventListener("visibilitychange", refresh);
		return () => {
			window.clearTimeout(timer);
			window.removeEventListener("pageshow", refresh);
			document.removeEventListener("visibilitychange", refresh);
		};
	}, []);

	return theme;
}
