import { useEffect, useState } from "preact/hooks";
import { MEADOW_VIDEO, VIDEO_LOAD_TIMEOUT, background, goodNetwork, resolveWallpaper, type NetworkInfo } from "../backgrounds.ts";
import { useStore } from "../store.ts";

/** A single still image. An unavailable image leaves the backdrop's gradient visible. */
function StillBackground({ src }: { src: string }) {
	const [ready, setReady] = useState(false);
	return (
		<img
			class={`home-still${ready ? " is-ready" : ""}`}
			src={src}
			alt=""
			decoding="async"
			onLoad={() => setReady(true)}
			onError={() => setReady(false)}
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
export function HomeBackground() {
	const { choice, custom, loaded } = useStore(background, (state) => state);
	const [random] = useState(Math.random);
	const waitingCustom = choice === "custom" && !loaded;
	const src = waitingCustom ? undefined : choice === "custom" && custom ? custom.url : resolveWallpaper(choice, random);

	return (
		<div class="home-backdrop" aria-hidden="true">
			{src && <StillBackground key={src} src={src} />}
			{choice === "meadow" && <MeadowVideo />}
		</div>
	);
}
