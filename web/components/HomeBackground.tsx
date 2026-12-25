import { useEffect, useState } from "preact/hooks";
import { MEADOW_VIDEO, VIDEO_LOAD_TIMEOUT, background, goodNetwork, resolveWallpaper, type NetworkInfo } from "../backgrounds.ts";
import { useStore } from "../store.ts";

/** Load one still at a time. If both sources fail, the gradient stays visible. */
function StillBackground({ src, fallback }: { src: string; fallback?: string }) {
	const [ready, setReady] = useState(false);
	const [failed, setFailed] = useState(false);
	return (
		<img
			class={`home-still${fallback && !failed ? " home-still-holiday" : ""}${ready ? " is-ready" : ""}`}
			src={failed && fallback ? fallback : src}
			alt=""
			decoding="async"
			onLoad={() => setReady(true)}
			onError={() => {
				setReady(false);
				setFailed(true);
			}}
		/>
	);
}

/** Only mounted after an explicit video selection. The still remains until playback starts. */
function MeadowVideo() {
	const connection = (navigator as Navigator & { connection?: NetworkInfo }).connection;
	const [failed, setFailed] = useState(() => !goodNetwork(connection));
	const [playing, setPlaying] = useState(false);

	useEffect(() => {
		if (failed || playing) return;
		const timer = window.setTimeout(() => setFailed(true), VIDEO_LOAD_TIMEOUT);
		return () => window.clearTimeout(timer);
	}, [failed, playing]);

	if (failed) return null;
	return (
		<video
			class={`home-video${playing ? " is-ready" : ""}`}
			src={MEADOW_VIDEO}
			muted
			autoPlay
			loop
			playsInline
			disablePictureInPicture
			preload="auto"
			tabIndex={-1}
			onPlaying={() => setPlaying(true)}
			onError={() => setFailed(true)}
		/>
	);
}

/** Draw once per home visit and keep the choice stable as other controls change. */
export function HomeBackground({ holidayWallpaper }: { holidayWallpaper?: string }) {
	const { choice, custom, loaded } = useStore(background, (state) => state);
	const [random] = useState(Math.random);
	const waitingCustom = choice === "custom" && !loaded;
	const still = waitingCustom ? undefined : choice === "custom" && custom ? custom.url : resolveWallpaper(choice, random);
	const src = holidayWallpaper ?? still;

	return (
		<div class="home-backdrop" aria-hidden="true">
			{src && <StillBackground key={src} src={src} fallback={holidayWallpaper ? still : undefined} />}
			{choice === "meadow" && <MeadowVideo />}
		</div>
	);
}
