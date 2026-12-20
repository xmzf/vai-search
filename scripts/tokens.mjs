#!/usr/bin/env node
/**
 * Writes web/styles/tokens.css: every Material 3 color role for the light and
 * the dark scheme, as CSS custom properties, from one seed color.
 *
 *   node scripts/tokens.mjs [--seed "#rrggbb"] [--print]
 *
 * How it works. A Material tonal palette holds hue and chroma constant while
 * lightness steps through tones 0..100. Material measures those in HCT, whose
 * lightness is CIELAB L* and whose chroma is on another scale; so tones are
 * produced in CIELAB and the chroma is converted with a ratio calibrated on
 * Material's own palettes, then pulled back just enough to stay inside sRGB.
 * The scheme follows Material's TONAL_SPOT (the seed's hue for primary, a
 * muted secondary, a tertiary 60 degrees away, near-neutral surfaces, the
 * standard red for errors), with a more colorful primary and secondary than
 * its defaults, so that links and accents carry the brand.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const at = args.indexOf("--seed");
const SEED = (at !== -1 ? args[at + 1] : undefined) ?? "#5b5ce2";

const TARGET = new URL("../web/styles/tokens.css", import.meta.url);

// --- CIELAB <-> sRGB (D65) --------------------------------------------------

function hexToLab(hex) {
	if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error(`seed must look like "#rrggbb", got ${hex}`);
	const n = Number.parseInt(hex.slice(1), 16);
	return rgbToLab([(n >> 16) & 255, (n >> 8) & 255, n & 255]);
}

function rgbToLab([r, g, b]) {
	const linear = [r, g, b].map((v) => {
		v /= 255;
		return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
	});
	const [R, G, B] = linear;
	const x = (R * 0.4124564 + G * 0.3575761 + B * 0.1804375) / 0.95047;
	const y = R * 0.2126729 + G * 0.7151522 + B * 0.072175;
	const z = (R * 0.0193339 + G * 0.119192 + B * 0.9503041) / 1.08883;
	const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27) * t / 116 + 16 / 116);
	const [fx, fy, fz] = [f(x), f(y), f(z)];
	return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function labToRgb([L, a, b]) {
	const fy = (L + 16) / 116;
	const inverse = (t) => (t ** 3 > 216 / 24389 ? t ** 3 : ((116 * t - 16) * 27) / 24389);
	const x = inverse(fy + a / 500) * 0.95047;
	const y = inverse(fy);
	const z = inverse(fy - b / 200) * 1.08883;
	const linear = [
		x * 3.2404542 + y * -1.5371385 + z * -0.4985314,
		x * -0.969266 + y * 1.8760108 + z * 0.041556,
		x * 0.0556434 + y * -0.2040259 + z * 1.0572252,
	];
	return linear.map((v) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
}

const inGamut = (rgb) => rgb.every((v) => v >= -0.5 && v <= 255.5);
const toHex = (rgb) =>
	"#" +
	rgb
		.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0"))
		.join("");

// --- Tonal palette ------------------------------------------------------------

/**
 * CIELAB chroma per unit of HCT chroma around the hue circle, by CIELAB hue
 * angle. HCT's chroma is not a constant multiple of CIELAB's: the same HCT
 * chroma is a visibly narrower sRGB slice in reds and teals than in blues and
 * purples. The points are read off Material's published palettes.
 */
const CHROMA_RATIO = [
	[0, 0.95],
	[40, 0.83],
	[70, 0.95],
	[95, 1.14],
	[120, 1.0],
	[145, 0.81],
	[180, 0.7],
	[200, 0.64],
	[230, 0.85],
	[260, 1.05],
	[280, 1.21],
	[305, 1.18],
	[330, 1.05],
	[360, 0.95],
];

function chromaRatio(hue) {
	const degrees = ((hue % 360) + 360) % 360;
	for (let i = 0; i < CHROMA_RATIO.length - 1; i += 1) {
		const [from, ratio] = CHROMA_RATIO[i];
		const [to, next] = CHROMA_RATIO[i + 1];
		if (degrees >= from && degrees <= to) return ratio + ((degrees - from) / (to - from)) * (next - ratio);
	}
	return CHROMA_RATIO[0][1];
}

/** A palette: `color(tone)` for 0..100 with one hue and one HCT chroma. */
function palette(hue, hctChroma) {
	const radians = (hue * Math.PI) / 180;
	const chroma = hctChroma * chromaRatio(hue);
	const cos = Math.cos(radians);
	const sin = Math.sin(radians);
	return (tone) => {
		if (tone <= 0) return "#000000";
		if (tone >= 100) return "#ffffff";
		// The most colorful in-gamut color at this tone, by bisection.
		let low = 0;
		let high = chroma;
		for (let i = 0; i < 24; i += 1) {
			const mid = (low + high) / 2;
			if (inGamut(labToRgb([tone, mid * cos, mid * sin]))) low = mid;
			else high = mid;
		}
		return toHex(labToRgb([tone, low * cos, low * sin]));
	};
}

/** HCT chroma of each palette. TONAL_SPOT's are 36 / 16 / 24 / 6 / 8; see the header for why primary is brighter. */
const CHROMA = { primary: 56, secondary: 24, tertiary: 36, neutral: 4, neutralVariant: 8 };

/** TONAL_SPOT from a seed color. */
function schemes(seed) {
	const [, a, b] = hexToLab(seed);
	const hue = Math.hypot(a, b) < 1 ? 270 : (Math.atan2(b, a) * 180) / Math.PI;
	const P = palette(hue, CHROMA.primary);
	const S = palette(hue, CHROMA.secondary);
	const T = palette(hue + 60, CHROMA.tertiary);
	const E = palette(40, 84);
	const N = palette(hue, CHROMA.neutral);
	const V = palette(hue, CHROMA.neutralVariant);
	const palettes = { primary: P, secondary: S, tertiary: T, error: E, neutral: N, neutralVariant: V };
	return {
		palettes,
		light: {
			primary: P(40),
			"on-primary": P(100),
			"primary-container": P(90),
			"on-primary-container": P(10),
			secondary: S(40),
			"on-secondary": S(100),
			"secondary-container": S(90),
			"on-secondary-container": S(10),
			tertiary: T(40),
			"on-tertiary": T(100),
			"tertiary-container": T(90),
			"on-tertiary-container": T(10),
			error: E(40),
			"on-error": E(100),
			"error-container": E(90),
			"on-error-container": E(10),
			background: N(98),
			"on-background": N(10),
			surface: N(98),
			"on-surface": N(10),
			"surface-variant": V(90),
			"on-surface-variant": V(30),
			outline: V(50),
			"outline-variant": V(80),
			"inverse-surface": N(20),
			"inverse-on-surface": N(95),
			"inverse-primary": P(80),
			shadow: N(0),
			scrim: N(0),
			"surface-dim": N(87),
			"surface-bright": N(98),
			"surface-container-lowest": N(100),
			"surface-container-low": N(96),
			"surface-container": N(94),
			"surface-container-high": N(92),
			"surface-container-highest": N(90),
			"surface-tint": P(40),
		},
		dark: {
			primary: P(80),
			"on-primary": P(20),
			"primary-container": P(30),
			"on-primary-container": P(90),
			secondary: S(80),
			"on-secondary": S(20),
			"secondary-container": S(30),
			"on-secondary-container": S(90),
			tertiary: T(80),
			"on-tertiary": T(20),
			"tertiary-container": T(30),
			"on-tertiary-container": T(90),
			error: E(80),
			"on-error": E(20),
			"error-container": E(30),
			"on-error-container": E(90),
			background: N(6),
			"on-background": N(90),
			surface: N(6),
			"on-surface": N(90),
			"surface-variant": V(30),
			"on-surface-variant": V(80),
			outline: V(60),
			"outline-variant": V(30),
			"inverse-surface": N(90),
			"inverse-on-surface": N(20),
			"inverse-primary": P(40),
			shadow: N(0),
			scrim: N(0),
			"surface-dim": N(6),
			"surface-bright": N(24),
			"surface-container-lowest": N(4),
			"surface-container-low": N(10),
			"surface-container": N(12),
			"surface-container-high": N(17),
			"surface-container-highest": N(22),
			"surface-tint": P(80),
		},
	};
}

// --- Output ---------------------------------------------------------------------

/** `#rrggbb` → `r, g, b`, for state layers written as rgba(). */
const channels = (hex) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(", ");

function block(scheme, extra) {
	const roles = Object.entries(scheme)
		.map(([role, value]) => `\t--md-sys-color-${role}: ${value};`)
		.join("\n");
	return `${extra}\n${roles}`;
}

function stateLayers(name, color) {
	const rgb = channels(color);
	return [
		`\t--md-sys-state-${name}-hover: rgba(${rgb}, 0.08);`,
		`\t--md-sys-state-${name}-focus: rgba(${rgb}, 0.1);`,
		`\t--md-sys-state-${name}-pressed: rgba(${rgb}, 0.1);`,
	].join("\n");
}

/**
 * Accents that come straight from the V mark: the gradient and soft glows of
 * the start page, the focus ring of its search box.
 */
function brand(scheme, primary, tertiary) {
	const rgba = (hex, alpha) => `rgba(${channels(hex)}, ${alpha})`;
	const [blue, orange, purple] = scheme === "dark" ? [0.22, 0.13, 0.2] : [0.1, 0.08, 0.08];
	return [
		`--vai-brand-start: ${primary};`,
		`--vai-brand-end: ${tertiary};`,
		`--vai-focus-ring: ${rgba(primary, scheme === "dark" ? 0.32 : 0.2)};`,
		`--vai-glow-blue: ${rgba("#1e5ef8", blue)};`,
		`--vai-glow-orange: ${rgba("#fca117", orange)};`,
		`--vai-glow-purple: ${rgba("#6e3aee", purple)};`,
	].join("\n");
}

const { light, dark, palettes } = schemes(SEED);
const css = `/* Generated by scripts/tokens.mjs from seed ${SEED}. Do not edit.
   Material 3 color roles, TONAL_SPOT: the light scheme on :root, the dark
   scheme when the system asks for it or when data-theme="dark" is set. */

:root {
\tcolor-scheme: light;
${block(light, [brand("light", palettes.primary(40), palettes.tertiary(40)), stateLayers("on-surface", light["on-surface"])].join("\n"))}
}

@media (prefers-color-scheme: dark) {
\t:root:not([data-theme="light"]) {
\t\tcolor-scheme: dark;
${block(dark, [brand("dark", palettes.primary(30), palettes.tertiary(30)), stateLayers("on-surface", dark["on-surface"])].join("\n"))
	.split("\n")
	.map((line) => `\t\t${line}`)
	.join("\n")}
\t}
}

:root[data-theme="dark"] {
\tcolor-scheme: dark;
${block(dark, [brand("dark", palettes.primary(30), palettes.tertiary(30)), stateLayers("on-surface", dark["on-surface"])].join("\n"))}
}
`;

mkdirSync(dirname(fileURLToPath(TARGET)), { recursive: true });
writeFileSync(TARGET, css);
console.log(`wrote ${fileURLToPath(TARGET)} from seed ${SEED}`);
if (args.includes("--print")) {
	console.log("light primary", light.primary, "container", light["primary-container"], "tertiary", light.tertiary, "surface", light.surface, "on-surface", light["on-surface"]);
	console.log("dark  primary", dark.primary, "container", dark["primary-container"], "tertiary", dark.tertiary, "surface", dark.surface, "on-surface", dark["on-surface"]);
}
