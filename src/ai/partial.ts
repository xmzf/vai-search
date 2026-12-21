/**
 * Turns the model's half-arrived JSON into a partial answer the page can show
 * while the rest is still streaming. The parser is deliberately tolerant: an
 * unterminated string, array or object simply keeps what has arrived so far.
 * Nothing from here is cached or treated as final — `normaliseDraft` and
 * `buildAnswer` still validate the complete JSON at the end.
 */
import { allSources, normaliseCitations, type AiBullet, type AiMode, type AiSection, type PartialAnswer } from "./answer.ts";
import type { RankedItem } from "../search/rank.ts";

class PartialParser {
	private readonly text: string;
	private i = 0;

	constructor(text: string) {
		const start = text.indexOf("{");
		this.text = text;
		this.i = start >= 0 ? start : text.length;
	}

	parse(): unknown {
		if (this.i >= this.text.length) return undefined;
		return this.value();
	}

	private skipSpace(): void {
		while (this.i < this.text.length && /\s/.test(this.text[this.i]!)) this.i += 1;
	}

	private value(): unknown {
		this.skipSpace();
		if (this.i >= this.text.length) return undefined;
		const ch = this.text[this.i];
		if (ch === "{") return this.object();
		if (ch === "[") return this.array();
		if (ch === '"') return this.string();
		const rest = this.text.slice(this.i);
		const literal = /^(?:true|false|null)/.exec(rest);
		if (literal) {
			this.i += literal[0].length;
			return JSON.parse(literal[0]);
		}
		const number = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(rest);
		if (number) {
			this.i += number[0].length;
			return Number(number[0]);
		}
		return undefined;
	}

	private string(): string | undefined {
		this.i += 1; // opening quote
		let out = "";
		while (this.i < this.text.length) {
			const ch = this.text[this.i]!;
			if (ch === '"') {
				this.i += 1;
				return out;
			}
			if (ch === "\\") {
				this.i += 1;
				if (this.i >= this.text.length) return out; // escaped char has not arrived
				const esc = this.text[this.i]!;
				if (esc === "u") {
					const hex = this.text.slice(this.i + 1, this.i + 5);
					if (hex.length < 4) {
						this.i = this.text.length;
						return out;
					}
					if (/^[0-9a-fA-F]{4}$/.test(hex)) {
						out += String.fromCharCode(Number.parseInt(hex, 16));
						this.i += 5;
					} else {
						this.i += 1;
					}
				} else {
					const escapes: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
					out += escapes[esc] ?? esc;
					this.i += 1;
				}
			} else {
				out += ch;
				this.i += 1;
			}
		}
		return out;
	}

	private object(): Record<string, unknown> | undefined {
		this.i += 1; // {
		const obj: Record<string, unknown> = {};
		for (;;) {
			this.skipSpace();
			if (this.i >= this.text.length) return obj;
			if (this.text[this.i] === "}") {
				this.i += 1;
				return obj;
			}
			if (this.text[this.i] !== '"') return obj;
			const key = this.string();
			if (key === undefined) return obj;
			this.skipSpace();
			if (this.text[this.i] !== ":") return obj;
			this.i += 1;
			this.skipSpace();
			const val = this.value();
			if (val === undefined) return obj;
			obj[key] = val;
			this.skipSpace();
			const next = this.text[this.i];
			if (next === ",") {
				this.i += 1;
				continue;
			}
			if (next === "}") {
				this.i += 1;
				return obj;
			}
			if (this.i >= this.text.length) return obj;
			return obj;
		}
	}

	private array(): unknown[] | undefined {
		this.i += 1; // [
		const arr: unknown[] = [];
		for (;;) {
			this.skipSpace();
			if (this.i >= this.text.length) return arr;
			if (this.text[this.i] === "]") {
				this.i += 1;
				return arr;
			}
			const val = this.value();
			if (val === undefined) return arr;
			arr.push(val);
			this.skipSpace();
			const next = this.text[this.i];
			if (next === ",") {
				this.i += 1;
				continue;
			}
			if (next === "]") {
				this.i += 1;
				return arr;
			}
			if (this.i >= this.text.length) return arr;
			return arr;
		}
	}
}

/** Parses a JSON object that may still be arriving. */
export function parsePartialJson(text: string): unknown {
	return new PartialParser(text).parse();
}

function clean(value: unknown, max: number): string {
	if (typeof value !== "string") return "";
	return value
		.replace(/\*\*([^*]+)\*\*/g, "$1")
		.replace(/__([^_]+)__/g, "$1")
		.replace(/`([^`]+)`/g, "$1")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, max);
}

/** Builds what the page shows mid-stream for a buffer of model output. */
export function partialAnswer(raw: string, mode: AiMode, maxSources: number, items: readonly RankedItem[]): PartialAnswer {
	const parsed = parsePartialJson(raw);
	const record = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
	const heading = clean(record.heading, 80);
	const summary = normaliseCitations(clean(record.summary, 2400), maxSources).text;

	const sections: AiSection[] = [];
	if (mode === "full" && Array.isArray(record.sections)) {
		for (const entry of record.sections.slice(0, 5)) {
			if (!entry || typeof entry !== "object") continue;
			const section = entry as Record<string, unknown>;
			const sectionHeading = clean(section.heading, 80);
			const rawBullets = Array.isArray(section.bullets) ? section.bullets : [];
			const bullets: AiBullet[] = [];
			for (const entryBullet of rawBullets.slice(0, 4)) {
				if (!entryBullet || typeof entryBullet !== "object") continue;
				const bullet = entryBullet as Record<string, unknown>;
				const text = normaliseCitations(clean(bullet.text, 600), maxSources);
				const cites = new Set<number>(text.cites);
				if (Array.isArray(bullet.cites)) {
					for (const value of bullet.cites) {
						if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= maxSources) cites.add(value);
					}
				}
				if (text.text !== "") bullets.push({ text: text.text, cites: [...cites].sort((a, b) => a - b) });
			}
			if (sectionHeading !== "" || bullets.length > 0) sections.push({ heading: sectionHeading, bullets });
		}
	}

	return { heading, summary, sections, sources: allSources(items) };
}
