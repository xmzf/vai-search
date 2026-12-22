import { useEffect, useRef, useState } from "preact/hooks";
import {
	AUTO_RANDOM,
	VIDEO_BACKGROUNDS,
	VIDEO_LOAD_TIMEOUT,
	background,
	goodNetwork,
	resolveScene,
	shouldPlayVideo,
	type BackgroundScene,
	type NetworkInfo,
} from "../backgrounds.ts";
import { useStore } from "../store.ts";

/** Phones and narrow screens keep the still artwork unless a video is picked explicitly. */
function isMobileView(): boolean {
	return window.matchMedia("(max-width: 800px)").matches || window.matchMedia("(pointer: coarse) and (max-width: 1024px)").matches;
}

function connectionInfo(): NetworkInfo | undefined {
	return (navigator as Navigator & { connection?: NetworkInfo }).connection;
}

/**
 * The start page backdrop. The original still artwork is the base layer; a
 * loop fades in over it once it is actually playing. A slow link, data saving
 * or a load that does not finish in time keeps the still background instead.
 */
export function HomeBackground() {
	const { choice, custom, loaded } = useStore(background, (state) => state);
	const [mobile, setMobile] = useState(isMobileView);
	const [reducedMotion, setReducedMotion] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
	const [playing, setPlaying] = useState(false);
	const [failed, setFailed] = useState(false);
	const [attempt, setAttempt] = useState(0);
	const video = useRef<HTMLVideoElement>(null);

	// A custom file is still being read from this device's storage; do not flash a random loop meanwhile.
	const waitingCustom = choice === "custom" && !loaded && !custom;
	const scene: BackgroundScene = resolveScene(choice, { mobile, random: AUTO_RANDOM, hasCustom: custom !== null });
	const builtin = scene === "meadow" ? VIDEO_BACKGROUNDS[0] : undefined;
	const videoSrc = scene === "custom" && custom?.kind === "video" ? custom.url : builtin?.src;
	const imageSrc = scene === "custom" && custom?.kind === "image" ? custom.url : undefined;
	const layerKey = videoSrc ?? imageSrc ?? scene;
	// A small still picture shows while the loop is still arriving.
	const poster = builtin?.thumb;

	useEffect(() => {
		const mobileQuery = window.matchMedia("(max-width: 800px)");
		const coarseQuery = window.matchMedia("(pointer: coarse) and (max-width: 1024px)");
		const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
		const update = () => setMobile(mobileQuery.matches || coarseQuery.matches);
		const updateMotion = () => setReducedMotion(motionQuery.matches);
		update();
		updateMotion();
		mobileQuery.addEventListener("change", update);
		coarseQuery.addEventListener("change", update);
		motionQuery.addEventListener("change", updateMotion);
		return () => {
			mobileQuery.removeEventListener("change", update);
			coarseQuery.removeEventListener("change", update);
			motionQuery.removeEventListener("change", updateMotion);
		};
	}, []);

	// A new scene starts fresh: the previous failure or playback state does not carry over.
	useEffect(() => {
		setPlaying(false);
		setFailed(false);
		setAttempt(0);
	}, [layerKey]);

	useEffect(() => {
		if (!videoSrc || waitingCustom) return;
		const element = video.current;
		if (!element) return;

		if (!shouldPlayVideo(choice, { connection: connectionInfo(), reducedMotion })) {
			setFailed(true);
			return;
		}

		let settled = false;
		const succeed = () => {
			if (settled) return;
			settled = true;
			window.clearTimeout(timer);
			// Autoplay can still be refused; the first frame then stays as a still backdrop.
			void element.play().catch(() => undefined);
		};
		const fail = () => {
			if (settled) return;
			settled = true;
			window.clearTimeout(timer);
			setPlaying(false);
			setFailed(true);
		};
		const timer = window.setTimeout(() => {
			// Only a video that has not produced a frame within the budget is abandoned.
			if (element.readyState >= 2) return;
			fail();
		}, VIDEO_LOAD_TIMEOUT);

		const onPlaying = () => setPlaying(true);
		const onReady = () => succeed();
		element.addEventListener("playing", onPlaying);
		element.addEventListener("loadeddata", onReady);
		element.addEventListener("canplay", onReady);
		element.addEventListener("error", fail);
		if (element.readyState >= 2) succeed();

		return () => {
			window.clearTimeout(timer);
			element.removeEventListener("playing", onPlaying);
			element.removeEventListener("loadeddata", onReady);
			element.removeEventListener("canplay", onReady);
			element.removeEventListener("error", fail);
		};
	}, [videoSrc, layerKey, choice, reducedMotion, attempt, waitingCustom]);

	// Retry once the connection turns out to be usable after a fallback.
	useEffect(() => {
		if (!videoSrc || !failed) return;
		const connection = connectionInfo() as
			| (NetworkInfo & { addEventListener?: (type: string, listener: () => void) => void; removeEventListener?: (type: string, listener: () => void) => void })
			| undefined;
		if (!connection?.addEventListener) return;
		const onChange = () => {
			if (goodNetwork(connection)) setAttempt((value) => value + 1);
		};
		connection.addEventListener("change", onChange);
		return () => connection.removeEventListener?.("change", onChange);
	}, [videoSrc, failed]);

	const active = imageSrc !== undefined || (videoSrc !== undefined && playing && !failed);

	return (
		<div class={`home-backdrop${active ? " is-active" : ""}${failed ? " is-fallback" : ""}`} aria-hidden="true">
			{imageSrc && <img class="home-custom" key={imageSrc} src={imageSrc} alt="" decoding="async" />}
			{videoSrc && !failed && !waitingCustom && (
				<video
					key={layerKey}
					ref={video}
					class="home-video"
					src={videoSrc}
					muted
					loop
					playsInline
					disablePictureInPicture
					preload="auto"
					poster={poster}
					tabIndex={-1}
				/>
			)}
		</div>
	);
}
