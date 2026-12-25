import { useState } from "preact/hooks";
import { useT } from "../prefs.ts";

export function HomeSnowStack() {
	const t = useT();
	const [count, setCount] = useState(0);
	const finished = count === 3;
	const action = t(finished ? "holiday.snow.reset" : "holiday.snow.add");

	return (
		<div class="home-snow-stack">
			<button
				type="button"
				class="home-snow-button"
				aria-label={action}
				title={action}
				onClick={() => setCount((current) => (current + 1) % 4)}
			>
				<span class="home-snow-scene" aria-hidden="true">
					{count === 0 && <span class="home-snow-ball home-snow-preview">+</span>}
					{count >= 1 && <span class="home-snow-ball home-snow-base" />}
					{count >= 2 && <span class="home-snow-ball home-snow-middle" />}
					{finished && <span class="home-snow-ball home-snow-head" />}
					{finished && <span class="home-snow-scarf" />}
				</span>
			</button>
			<span class="visually-hidden" role="status">
				{finished ? t("holiday.snow.complete") : count > 0 ? t("holiday.snow.progress", { count }) : ""}
			</span>
		</div>
	);
}
