import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import {
	background,
	clearCustomBackground,
	customKindOf,
	goodNetwork,
	resolveScene,
	setBackground,
	setBackgroundLayout,
	shouldPlayVideo,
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

test("automatic mode picks the loop on desktop, the still artwork on phones, and honours explicit picks", () => {
	assert.equal(resolveScene("auto", { mobile: false, random: 0.1, hasCustom: false }), "meadow");
	assert.equal(resolveScene("auto", { mobile: false, random: 0.9, hasCustom: false }), "classic");
	assert.equal(resolveScene("auto", { mobile: true, random: 0.1, hasCustom: false }), "classic");
	assert.equal(resolveScene("meadow", { mobile: true, random: 0.9, hasCustom: false }), "meadow");
	assert.equal(resolveScene("classic", { mobile: false, random: 0.1, hasCustom: false }), "classic");
	// A custom pick without a stored file falls back to the automatic choice.
	assert.equal(resolveScene("custom", { mobile: false, random: 0.1, hasCustom: false }), "meadow");
	assert.equal(resolveScene("custom", { mobile: true, random: 0.1, hasCustom: false }), "classic");
	assert.equal(resolveScene("custom", { mobile: false, random: 0.9, hasCustom: true }), "custom");
});

test("slow or data-saving connections and reduced motion keep the still background", () => {
	assert.equal(goodNetwork(undefined), true);
	assert.equal(goodNetwork({}), true);
	assert.equal(goodNetwork({ effectiveType: "4g", downlink: 2 }), true);
	assert.equal(goodNetwork({ saveData: true, downlink: 10 }), false);
	assert.equal(goodNetwork({ effectiveType: "2g" }), false);
	assert.equal(goodNetwork({ effectiveType: "slow-2g" }), false);
	assert.equal(goodNetwork({ effectiveType: "3g", downlink: 0.3 }), false);

	assert.equal(shouldPlayVideo("auto", { connection: { effectiveType: "4g", downlink: 1.5 }, reducedMotion: false }), true);
	assert.equal(shouldPlayVideo("auto", { connection: { saveData: true }, reducedMotion: false }), false);
	assert.equal(shouldPlayVideo("auto", { connection: { effectiveType: "4g", downlink: 4 }, reducedMotion: true }), false);
	// An explicit pick still plays when the system asks for reduced motion.
	assert.equal(shouldPlayVideo("meadow", { connection: { effectiveType: "4g", downlink: 4 }, reducedMotion: true }), true);
	assert.equal(shouldPlayVideo("custom", { connection: { effectiveType: "3g", downlink: 0.3 } }), false);
});

test("custom files must be pictures or videos", () => {
	assert.equal(customKindOf({ type: "image/png", name: "a.png" }), "image");
	assert.equal(customKindOf({ type: "video/mp4", name: "a.mp4" }), "video");
	assert.equal(customKindOf({ type: "", name: "photo.WEBP" }), "image");
	assert.equal(customKindOf({ type: "", name: "clip.mov" }), "video");
	assert.equal(customKindOf({ type: "application/pdf", name: "a.pdf" }), undefined);
	assert.equal(customKindOf({ type: "", name: "notes.txt" }), undefined);
});

test("the chosen background and its size are remembered locally", async (t) => {
	mockStorage(t);
	assert.equal(background.get().choice, "auto");
	assert.equal(background.get().layout, "landscape");
	setBackground("custom");
	assert.equal(background.get().choice, "auto", "no custom file yet, so nothing changes");
	setBackground("meadow");
	assert.equal(background.get().choice, "meadow");
	assert.equal(window.localStorage.getItem("vai-background"), "meadow");
	setBackground("classic");
	assert.equal(window.localStorage.getItem("vai-background"), "classic");
	setBackgroundLayout("full");
	assert.equal(background.get().layout, "full");
	assert.equal(window.localStorage.getItem("vai-background-layout"), "full");
	await clearCustomBackground();
	assert.equal(background.get().choice, "classic");
});
