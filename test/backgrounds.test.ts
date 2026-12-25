import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import {
	background,
	goodNetwork,
	isCustomImage,
	normalizeBackgroundChoice,
	resolveWallpaper,
	setBackground,
	setBackgroundLayout,
	setCustomBackground,
} from "../web/backgrounds.ts";

function mockStorage(t: TestContext) {
	const entries = new Map<string, string>();
	const localStorage = {
		getItem: (key: string) => entries.get(key) ?? null,
		setItem: (key: string, value: string) => entries.set(key, value),
		removeItem: (key: string) => entries.delete(key),
	};
	Object.defineProperty(globalThis, "window", { configurable: true, value: { localStorage } });
	t.after(() => Reflect.deleteProperty(globalThis, "window"));
}

test("random backgrounds cover both collections, and each category stays within its own stills", () => {
	const nature = Array.from({ length: 6 }, (_, i) => resolveWallpaper("nature", (i + 0.5) / 6));
	const abstract = Array.from({ length: 6 }, (_, i) => resolveWallpaper("abstract", (i + 0.5) / 6));
	const auto = Array.from({ length: 12 }, (_, i) => resolveWallpaper("auto", (i + 0.5) / 12));
	assert.equal(new Set(auto).size, 12);
	assert.deepEqual(auto, [...nature, ...abstract]);
	assert.ok(nature.every((src) => src.startsWith("/bg-nature-")));
	assert.ok(abstract.every((src) => src.startsWith("/bg-abstract-")));
	assert.equal(resolveWallpaper("custom", 0.9), resolveWallpaper("auto", 0.9));
	assert.equal(resolveWallpaper("meadow", 0.9), "/bg-nature-meadow.webp");
	for (const src of auto) {
		const bytes = readFileSync(new URL(`../public${src}`, import.meta.url));
		assert.equal(bytes.toString("ascii", 8, 12), "WEBP");
		assert.ok(bytes.length < 220 * 1024, `${src} should remain lightweight`);
	}
});

test("legacy preferences and manual video selection are recognized", () => {
	assert.equal(normalizeBackgroundChoice(null), "auto");
	assert.equal(normalizeBackgroundChoice("classic"), "auto");
	assert.equal(normalizeBackgroundChoice("unknown"), "auto");
	for (const choice of ["auto", "nature", "abstract", "meadow", "custom"]) {
		assert.equal(normalizeBackgroundChoice(choice), choice);
	}
});

test("slow or data-saving connections skip the optional video", () => {
	assert.equal(goodNetwork(undefined), true);
	assert.equal(goodNetwork({}), true);
	assert.equal(goodNetwork({ effectiveType: "4g", downlink: 2 }), true);
	assert.equal(goodNetwork({ saveData: true, downlink: 10 }), false);
	assert.equal(goodNetwork({ effectiveType: "2g" }), false);
	assert.equal(goodNetwork({ effectiveType: "slow-2g" }), false);
	assert.equal(goodNetwork({ effectiveType: "3g", downlink: 0.3 }), false);
});

test("custom uploads accept pictures and reject video and non-image files", async () => {
	assert.equal(isCustomImage({ type: "image/png", name: "a.png" }), true);
	assert.equal(isCustomImage({ type: "", name: "photo.WEBP" }), true);
	assert.equal(isCustomImage({ type: "video/mp4", name: "a.mp4" }), false);
	assert.equal(isCustomImage({ type: "", name: "clip.mov" }), false);
	assert.equal(isCustomImage({ type: "application/pdf", name: "a.jpg" }), false);
	assert.equal(await setCustomBackground(new File(["video"], "clip.mp4", { type: "video/mp4" })), "type");
	assert.equal(await setCustomBackground(new File([new Uint8Array(20 * 1024 * 1024 + 1)], "large.png", { type: "image/png" })), "size");
});

test("the chosen background and its size are remembered locally", (t) => {
	mockStorage(t);
	assert.equal(background.get().choice, "auto");
	assert.equal(background.get().layout, "full");
	setBackground("custom");
	assert.equal(background.get().choice, "auto", "no custom file yet, so nothing changes");
	setBackground("nature");
	assert.equal(window.localStorage.getItem("vai-background"), "nature");
	setBackground("abstract");
	assert.equal(window.localStorage.getItem("vai-background"), "abstract");
	setBackground("meadow");
	assert.equal(window.localStorage.getItem("vai-background"), "meadow");
	setBackgroundLayout("landscape");
	assert.equal(background.get().layout, "landscape");
	assert.equal(window.localStorage.getItem("vai-background-layout"), "landscape");
});
