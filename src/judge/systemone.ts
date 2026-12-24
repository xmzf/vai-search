/**
 * Decision models that speak the System One dialect: TypeSafe's Jev, Cloudflare's
 * Clef and Clef-flash, and OpenAI's GPT-6 Luna. They answer typed questions
 * about a state (a request, a list of results) with probabilities instead of
 * generating text, which is what makes them good at choosing sources, time
 * windows and spans, and at scoring relevance.
 *
 * Providers are tried in order; the first one with credentials is primary and
 * the others are fallbacks for credit, rate-limit and server failures. The
 * chain is built from environment variables in `config.ts`.
 *
 * Adapted from Jev Search (https://github.com/superagents-lab/jev-search),
 * MIT License, Copyright (c) 2026 Search1API.
 * - TypeSafe System One. Docs: https://docs.typesafe.ai/api
 * - Vercel AI Gateway, model `typesafe-ai/jev`.
 * - Cloudflare Workers AI binding, models `typesafe/jev`, `@cf/cloudflare/clef`, `@cf/cloudflare/clef-flash`.
 * - OpenAI Decisions API, model `gpt-6-luna`.
 */
import { WINDOWS, SOURCES, type SourceId, type WindowId } from "../search/sources.ts";
import type { Intent, Judge, RerankInput, SpanContext, SpanQueries } from "./judge.ts";

export type ProviderId = "typesafe" | "vercel" | "cloudflare" | "clef" | "clef-flash" | "openai";

/** The part of Cloudflare's `Ai` binding this client uses. */
export interface JevBinding {
	run(model: string, inputs: unknown, options?: { signal?: AbortSignal }): Promise<unknown>;
}

export type ProviderConfig =
	| { provider: "typesafe"; apiKey: string; model?: string; baseUrl?: string }
	| { provider: "vercel"; apiKey: string; model?: string }
	| { provider: "cloudflare"; ai: JevBinding; model?: string }
	| { provider: "clef" | "clef-flash"; ai: JevBinding }
	| { provider: "openai"; apiKey: string; model?: string };

/** Ordered: the first provider is primary, the rest are fallbacks. */
export interface JudgeConfig {
	providers: ProviderConfig[];
}

export type NoulQuestion = { type: "noul"; instructions: string; criteria?: { true?: string; false?: string } };
export type ChoiceQuestion = { type: "choice"; instructions: string; criteria: Record<string, string | null> };
export type Question = NoulQuestion | ChoiceQuestion;

type NoulAnswer = { type: "noul"; noul: number };
type ChoiceAnswer = { type: "choice"; choice: string; probabilities: Record<string, number>; confidence: number };
type Answer = NoulAnswer | ChoiceAnswer;

export interface SystemOneResponse {
	model: string;
	provider: ProviderId;
	answers: Record<string, Answer>;
	usage: { input_tokens: number; output_tokens: number };
}

export class ProviderError extends Error {
	status: number;
	provider: ProviderId;
	constructor(status: number, message: string, provider: ProviderId) {
		super(message);
		this.name = "ProviderError";
		this.status = status;
		this.provider = provider;
	}
}

const TYPESAFE_BASE_URL = "https://api.typesafe.ai";
const TYPESAFE_MODEL = "jev-latest";
/** JevModel's System One endpoint accepts at most 8 questions and 20 options per choice. */
const TYPESAFE_MAX_QUESTIONS = 8;
const TYPESAFE_MAX_OPTIONS = 20;
const VERCEL_URL = "https://ai-gateway.vercel.sh/v4/ai/evaluation-model";
const VERCEL_MODEL = "typesafe-ai/jev";
const CLOUDFLARE_MODEL = "typesafe/jev";
const OPENAI_URL = "https://api.openai.com/v1/decisions";
export const OPENAI_MODEL = "gpt-6-luna";

const DISPLAY_NAME: Record<ProviderId, string> = {
	typesafe: "Jev",
	vercel: "Jev",
	cloudflare: "Jev",
	clef: "Clef",
	"clef-flash": "Clef-flash",
	openai: "GPT-6 Luna",
};

function failureMessage(status: number, provider: ProviderId): string {
	// Provider error bodies are implementation details and may contain request data.
	const model = DISPLAY_NAME[provider];
	if (status >= 500) return `${model} is temporarily unavailable. Please try again shortly.`;
	if (status === 429) return `${model} is receiving too many requests. Please try again shortly.`;
	return `${model} could not process this request (HTTP ${status}).`;
}

async function postJson(provider: ProviderId, url: string, headers: Record<string, string>, body: unknown, signal?: AbortSignal): Promise<unknown> {
	const response = await fetch(url, {
		method: "POST",
		headers: { ...headers, "Content-Type": "application/json" },
		body: JSON.stringify(body),
		signal,
	});
	if (!response.ok) {
		await response.body?.cancel().catch(() => undefined);
		throw new ProviderError(response.status, failureMessage(response.status, provider), provider);
	}
	return response.json();
}

type NativeResponse = Omit<SystemOneResponse, "provider">;

function normalise(provider: ProviderId, model: string, body: Partial<NativeResponse> | null | undefined): SystemOneResponse {
	return {
		model: body?.model ?? model,
		provider,
		answers: body?.answers ?? {},
		usage: {
			input_tokens: body?.usage?.input_tokens ?? 0,
			output_tokens: body?.usage?.output_tokens ?? 0,
		},
	};
}

type AskedQuestion = { name: string; question: Question };

/**
 * A choice with more options than the endpoint accepts is asked as several
 * choice questions over consecutive slices of its criteria. The `__<n>`
 * suffix marks the slices, which `callTypeSafe` folds back into one answer.
 */
function choiceParts(name: string, question: ChoiceQuestion): AskedQuestion[] {
	const entries = Object.entries(question.criteria);
	if (entries.length <= TYPESAFE_MAX_OPTIONS) return [{ name, question }];
	const count = Math.ceil(entries.length / TYPESAFE_MAX_OPTIONS);
	const size = Math.ceil(entries.length / count);
	const parts: AskedQuestion[] = [];
	for (let start = 0; start < entries.length; start += size) {
		parts.push({
			name: `${name}__${start / size}`,
			question: {
				type: "choice",
				instructions: `${question.instructions} Only a subset of the options is shown here; choose the single best option among these.`,
				criteria: Object.fromEntries(entries.slice(start, start + size)),
			},
		});
	}
	return parts;
}

/** The best option across slices of one split choice, with the option probabilities joined. */
function mergeChoiceParts(parts: Answer[]): ChoiceAnswer | undefined {
	const probabilities: Record<string, number> = {};
	let best: ChoiceAnswer | undefined;
	let bestProbability = -1;
	for (const answer of parts) {
		if (answer.type !== "choice") continue;
		for (const [option, probability] of Object.entries(answer.probabilities ?? {})) probabilities[option] = probability;
		const probability = answer.probabilities?.[answer.choice] ?? answer.confidence ?? 0;
		if (probability > bestProbability) {
			bestProbability = probability;
			best = answer;
		}
	}
	if (!best) return undefined;
	return { type: "choice", choice: best.choice, probabilities, confidence: best.confidence };
}

/**
 * Slices of one choice share a task. Only the first slice in a request carries
 * the full instructions; the others point at it, so the wording is not billed
 * once per slice. When a batch starts mid-way through a split, its first slice
 * keeps the full instructions.
 */
function shareInstructions(batch: AskedQuestion[]): AskedQuestion[] {
	const firstPart = new Map<string, string>();
	for (const item of batch) {
		const match = /^(.+)__(\d+)$/.exec(item.name);
		if (!match) continue;
		const base = match[1]!;
		const index = Number(match[2]);
		const current = firstPart.get(base);
		if (current === undefined || index < Number(/__(\d+)$/.exec(current)![1])) firstPart.set(base, item.name);
	}
	return batch.map((item) => {
		const match = /^(.+)__(\d+)$/.exec(item.name);
		if (!match) return item;
		const base = match[1]!;
		const first = firstPart.get(base);
		if (!first || first === item.name) return item;
		return {
			name: item.name,
			question: {
				type: "choice",
				instructions: `Same task as question \`${first}\`; choose the single best option among these.`,
				criteria: item.question.type === "choice" ? item.question.criteria : {},
			},
		};
	});
}

// TypeSafe / JevModel: the reference dialect. Requests are split to the
// endpoint's limits (at most 8 questions, 20 options per choice) and merged.
async function callTypeSafe(
	config: Extract<ProviderConfig, { provider: "typesafe" }>,
	state: unknown,
	questions: Record<string, Question>,
	signal?: AbortSignal,
): Promise<SystemOneResponse> {
	const model = config.model ?? TYPESAFE_MODEL;
	const baseUrl = config.baseUrl?.trim().replace(/\/+$/, "") || TYPESAFE_BASE_URL;
	const asked = Object.entries(questions).flatMap(([name, question]) => (question.type === "choice" ? choiceParts(name, question) : [{ name, question }]));
	const batches: AskedQuestion[][] = [];
	for (let start = 0; start < asked.length; start += TYPESAFE_MAX_QUESTIONS) {
		batches.push(asked.slice(start, start + TYPESAFE_MAX_QUESTIONS));
	}
	const responses = await Promise.all(
		batches.map((batch) =>
			postJson(
				"typesafe",
				`${baseUrl}/v1/systemone`,
				{ Authorization: `Bearer ${config.apiKey}` },
				{ state, model, questions: Object.fromEntries(shareInstructions(batch).map(({ name, question }) => [name, question])) },
				signal,
			),
		),
	);
	const answers: Record<string, Answer> = {};
	const split = new Map<string, Answer[]>();
	const usage = { input_tokens: 0, output_tokens: 0 };
	let reportedModel = model;
	for (const raw of responses) {
		const body = (raw ?? {}) as Partial<NativeResponse>;
		if (body.model) reportedModel = body.model;
		usage.input_tokens += body.usage?.input_tokens ?? 0;
		usage.output_tokens += body.usage?.output_tokens ?? 0;
		for (const [name, answer] of Object.entries(body.answers ?? {})) {
			const part = /^(.+)__\d+$/.exec(name);
			if (part) {
				const base = part[1]!;
				split.set(base, [...(split.get(base) ?? []), answer]);
			} else {
				answers[name] = answer;
			}
		}
	}
	for (const [name, parts] of split) {
		const merged = mergeChoiceParts(parts);
		if (merged) answers[name] = merged;
	}
	return { model: reportedModel, provider: "typesafe", answers, usage };
}

/** The binding reports upstream failures as thrown errors; recover an HTTP-like status from the message. */
function bindingStatus(error: unknown): number {
	const message = error instanceof Error ? error.message : String(error);
	if (/insufficient .*(balance|credits)|\b(2021|2049)\b/i.test(message)) return 402;
	if (/rate.?limit|too many requests|\b429\b/i.test(message)) return 429;
	const code = /\b(4\d\d|5\d\d)\b/.exec(message);
	return code ? Number(code[1]) : 502;
}

// Cloudflare Workers AI: same dialect, delivered through the `AI` binding.
async function callCloudflare(
	config: Extract<ProviderConfig, { ai: JevBinding }>,
	state: unknown,
	questions: Record<string, Question>,
	signal?: AbortSignal,
): Promise<SystemOneResponse> {
	const model = config.provider === "cloudflare" ? (config.model ?? CLOUDFLARE_MODEL) : config.provider;
	const bindingModel = config.provider === "cloudflare" ? model : `@cf/cloudflare/${model}`;
	const inputs = config.provider === "cloudflare" ? { state, questions } : { model, state, questions };
	let body: unknown;
	try {
		body = await config.ai.run(bindingModel, inputs, signal ? { signal } : {});
	} catch (error) {
		if (signal?.aborted) throw error;
		const status = bindingStatus(error);
		console.warn(`[judge] ${config.provider} binding failed: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`);
		throw new ProviderError(status, failureMessage(status, config.provider), config.provider);
	}
	// typesafe/jev answers through the binding wrapped in a result; Clef answers unwrapped. Read either.
	const wrapped = body as { answers?: unknown; result?: Partial<NativeResponse> } | null | undefined;
	const native = wrapped && !wrapped.answers && wrapped.result ? wrapped.result : (body as Partial<NativeResponse>);
	return normalise(config.provider, model, native);
}

// Vercel AI Gateway: the AI SDK evaluation-model dialect (specification v4).
type GatewayQuestion =
	| ChoiceQuestion
	| { type: "boolean"; instructions: string; criteria?: { true?: string; false?: string } };
type GatewayAnswer =
	| { type: "choice"; choice: string; probabilities?: Record<string, number> }
	| { type: "boolean"; probability: number }
	| { type: "score"; score: number; probabilities?: Record<string, number> };
interface GatewayResponse {
	answers?: Record<string, GatewayAnswer>;
	usage?: { inputTokens?: number; outputTokens?: number };
	providerMetadata?: { typesafe?: { confidence?: Record<string, number> } };
}

function fromGatewayAnswer(answer: GatewayAnswer, confidence: number | undefined): Answer | undefined {
	if (answer.type === "boolean") return { type: "noul", noul: answer.probability };
	if (answer.type === "choice") {
		const probabilities = answer.probabilities ?? { [answer.choice]: 1 };
		// TypeSafe's confidence arrives in provider metadata; the chosen option's probability is the stand-in.
		return { type: "choice", choice: answer.choice, probabilities, confidence: confidence ?? probabilities[answer.choice] ?? 1 };
	}
	return undefined;
}

async function callVercel(
	config: Extract<ProviderConfig, { provider: "vercel" }>,
	state: unknown,
	questions: Record<string, Question>,
	signal?: AbortSignal,
): Promise<SystemOneResponse> {
	const model = config.model ?? VERCEL_MODEL;
	const body = (await postJson(
		"vercel",
		VERCEL_URL,
		{
			Authorization: `Bearer ${config.apiKey}`,
			"ai-gateway-auth-method": "api-key",
			"ai-gateway-protocol-version": "0.0.1",
			"ai-evaluation-model-specification-version": "4",
			"ai-model-id": model,
		},
		{
			state,
			questions: Object.fromEntries(
				Object.entries(questions).map(([id, question]) => [
					id,
					question.type === "noul"
						? { type: "boolean" as const, instructions: question.instructions, ...(question.criteria ? { criteria: question.criteria } : {}) }
						: question,
				]),
			),
		},
		signal,
	)) as GatewayResponse;
	const confidence = body.providerMetadata?.typesafe?.confidence ?? {};
	const answers: Record<string, Answer> = {};
	for (const [id, answer] of Object.entries(body.answers ?? {})) {
		const converted = fromGatewayAnswer(answer, confidence[id]);
		if (converted) answers[id] = converted;
	}
	return {
		model,
		provider: "vercel",
		answers,
		usage: { input_tokens: body.usage?.inputTokens ?? 0, output_tokens: body.usage?.outputTokens ?? 0 },
	};
}

// OpenAI Decisions API: questions are a named array, `noul` is `predicate`, and evidence is text.
type OpenAIQuestion =
	| { type: "predicate"; name: string; instructions: string }
	| { type: "choice"; name: string; instructions: string; choices: { value: string; description?: string }[] };
type OpenAIAnswer =
	| { type: "predicate"; name: string; probability: number }
	| { type: "choice"; name: string; choice: string; probabilities?: { value: string; probability: number }[]; confidence?: number }
	| { type: "refusal" | "score"; name: string };
interface OpenAIResponse {
	model?: string;
	answers?: OpenAIAnswer[];
	usage?: { input_tokens?: number; output_tokens?: number };
}

function fromOpenAIAnswer(answer: OpenAIAnswer): Answer | undefined {
	if (answer.type === "predicate") return { type: "noul", noul: answer.probability };
	if (answer.type === "choice") {
		const probabilities = answer.probabilities?.length
			? Object.fromEntries(answer.probabilities.map((entry) => [entry.value, entry.probability]))
			: { [answer.choice]: 1 };
		return { type: "choice", choice: answer.choice, probabilities, confidence: answer.confidence ?? probabilities[answer.choice] ?? 1 };
	}
	// Returned without a probability when the model declines a question; such answers are dropped.
	return undefined;
}

async function callOpenAI(
	config: Extract<ProviderConfig, { provider: "openai" }>,
	state: unknown,
	questions: Record<string, Question>,
	signal?: AbortSignal,
): Promise<SystemOneResponse> {
	const model = config.model ?? OPENAI_MODEL;
	const body = (await postJson(
		"openai",
		OPENAI_URL,
		{ Authorization: `Bearer ${config.apiKey}` },
		{
			model,
			// The state keeps its field names, so instructions can still refer to `request` or `results[i]`.
			input: typeof state === "string" ? state : JSON.stringify(state),
			questions: Object.entries(questions).map(([name, question]) => {
				if (question.type === "choice") {
					return {
						type: "choice" as const,
						name,
						instructions: question.instructions,
						choices: Object.entries(question.criteria).map(([value, description]) => (description ? { value, description } : { value })),
					};
				}
				// Predicates have no criteria field, so the criteria become part of the instructions.
				const { true: yes, false: no } = question.criteria ?? {};
				return {
					type: "predicate" as const,
					name,
					instructions: [question.instructions, ...(yes ? [`True when: ${yes}`] : []), ...(no ? [`False when: ${no}`] : [])].join("\n"),
				};
			}),
		},
		signal,
	)) as OpenAIResponse;
	const answers: Record<string, Answer> = {};
	for (const answer of body.answers ?? []) {
		const converted = fromOpenAIAnswer(answer);
		if (converted) answers[answer.name] = converted;
	}
	return {
		model: body.model ?? model,
		provider: "openai",
		answers,
		usage: { input_tokens: body.usage?.input_tokens ?? 0, output_tokens: body.usage?.output_tokens ?? 0 },
	};
}

function callProvider(
	config: ProviderConfig,
	state: unknown,
	questions: Record<string, Question>,
	signal?: AbortSignal,
): Promise<SystemOneResponse> {
	switch (config.provider) {
		case "vercel":
			return callVercel(config, state, questions, signal);
		case "openai":
			return callOpenAI(config, state, questions, signal);
		case "cloudflare":
		case "clef":
		case "clef-flash":
			return callCloudflare(config, state, questions, signal);
		default:
			return callTypeSafe(config, state, questions, signal);
	}
}

/** Failures worth retrying elsewhere: a rejected or unauthorised request, no credit, throttled, or the service is down. */
export function isProviderOutage(error: unknown): boolean {
	return error instanceof ProviderError && (error.status === 400 || error.status === 401 || error.status === 403 || error.status === 402 || error.status === 422 || error.status === 429 || error.status >= 500);
}

/** Asks the provider chain; each fallback is tried once, in order, for outages only. */
export async function systemOne(
	config: JudgeConfig,
	state: unknown,
	questions: Record<string, Question>,
	signal?: AbortSignal,
): Promise<SystemOneResponse & { providerConfig: ProviderConfig }> {
	for (let index = 0; ; index += 1) {
		const provider = config.providers[index];
		if (!provider) throw new Error("No decision provider answered");
		try {
			const response = await callProvider(provider, state, questions, signal);
			return { ...response, providerConfig: provider };
		} catch (error) {
			const next = config.providers[index + 1];
			if (!next || !isProviderOutage(error) || signal?.aborted) throw error;
			const failed = error as ProviderError;
			console.warn(`[judge] ${failed.provider} returned HTTP ${failed.status}; retrying with ${next.provider}`);
		}
	}
}

// ---------------------------------------------------------------------------
// Spans: one coherent stretch of the user's own words per source
// ---------------------------------------------------------------------------

const LATIN_OR_DIGIT = /[A-Za-z0-9]/;
const PRODUCT_START = /[A-Z0-9]/;
/** Largest choice the model is asked; longer lists are sampled evenly. */
const MAX_CANDIDATES = 255;
/** Rerank reads only the opening of a snippet; the rest is mostly noise and tokens. */
const RERANK_SNIPPET_CHARS = 160;

function clip(text: string, max: number): string {
	return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/**
 * True when `text` names one of `names` as a place to search. A name directly
 * followed by a capitalised word or number is a product ("GitHub Actions",
 * "YouTube Shorts", "Reddit API") and does not count.
 */
export function mentionsScope(text: string, names: readonly string[]): boolean {
	const lower = text.toLowerCase();
	for (const name of names) {
		const needle = name.toLowerCase();
		for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, at + 1)) {
			const before = text[at - 1] ?? "";
			const after = text[at + name.length] ?? "";
			if (LATIN_OR_DIGIT.test(before) || LATIN_OR_DIGIT.test(after)) continue;
			const next = after === " " ? (text[at + name.length + 1] ?? "") : after;
			if (!PRODUCT_START.test(next)) return true;
		}
	}
	return false;
}

/** Every contiguous span on word boundaries, minus spans `exclude` rejects; index 0 is always the whole text. */
export function wordSpans(text: string, exclude: (span: string) => boolean = () => false): string[] {
	const parts = [...new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)].filter((part) => part.segment.trim());
	const values: string[] = [];
	for (let i = 0; i < parts.length; i += 1) {
		for (let j = i; j < parts.length; j += 1) {
			const first = parts[i];
			const last = parts[j];
			if (first && last) {
				const span = text.slice(first.index, last.index + last.segment.length);
				if (!exclude(span)) values.push(span);
			}
		}
	}
	const unique = [...new Set([text, ...values].filter(Boolean))];
	if (unique.length <= MAX_CANDIDATES) return unique;
	// Even sampling across all intervals: no language-specific stopword rules.
	const selected = [text];
	for (let i = 0; i < MAX_CANDIDATES - 1; i += 1) {
		selected.push(unique[1 + Math.floor((i * (unique.length - 1)) / (MAX_CANDIDATES - 1))]!);
	}
	return [...new Set(selected)];
}

// ---------------------------------------------------------------------------
// The judge
// ---------------------------------------------------------------------------

export class ModelJudge implements Judge {
	readonly id = "model";
	private readonly config: JudgeConfig;

	constructor(config: JudgeConfig) {
		this.config = config;
	}

	async inferIntent(
		{ request, candidates, now, chooseSources = true }: { request: string; candidates: string[]; now: Date; chooseSources?: boolean },
		signal?: AbortSignal,
	): Promise<Intent> {
		const windowCriteria: Record<string, string> = {};
		for (const window of WINDOWS) windowCriteria[window.id] = window.description;
		const questions: Record<string, Question> = {
			window: {
				type: "choice",
				instructions:
					"Does the request in `request` ask for recent results, and if so how recent? Judge only from what the request says or clearly implies; `now` is the current date. A request with no time cue wants any time.",
				criteria: windowCriteria,
			},
		};
		// Sources that ask the same question share one decision: fewer questions,
		// fewer tokens, and the same probability for each source in the group.
		const asks = new Map<string, { id: SourceId; ask: (typeof SOURCES)[number]["ask"]; sources: SourceId[] }>();
		for (const source of SOURCES) {
			const key = `${source.ask.question}\u0000${source.ask.yes}\u0000${source.ask.no}`;
			const group = asks.get(key);
			if (group) group.sources.push(source.id);
			else asks.set(key, { id: source.id, ask: source.ask, sources: [source.id] });
		}
		if (chooseSources) {
			for (const group of asks.values()) {
				questions[`want_${group.id}`] = {
					type: "noul",
					instructions: `About \`request\`: ${group.ask.question}`,
					criteria: { true: group.ask.yes, false: group.ask.no },
				};
			}
		}
		questions.overview = {
			type: "noul",
			instructions: "About `request`: would a short AI-written overview that summarizes the answer from web sources help the user?",
			criteria: {
				true: "The request asks for information, an explanation, a definition, a comparison or a how-to that web sources can summarize",
				false: "The request is navigational (opening a site or app), just a URL, or too vague for sources to answer",
			},
		};
		if (candidates.length > 1) {
			const criteria: Record<string, string> = {};
			candidates.forEach((candidate, i) => {
				criteria[`c${i}`] = candidate;
			});
			questions.query = {
				type: "choice",
				instructions:
					"Which candidate in `candidates` is the best keyword query to send to a search engine so the results match what the user is asking for in `request`? Prefer the candidate that keeps the subject and drops words about time, sources or phrasing that a search engine would treat as keywords.",
				criteria,
			};
			questions.entity = {
				type: "choice",
				instructions:
					"Which candidate in `candidates` is just the name or title of the thing the user is asking about in `request`, as you would type it into a catalogue? Prefer the shortest candidate that is still the full proper name.",
				criteria,
			};
		}

		const res = await systemOne(this.config, {
			request,
			now: now.toISOString().slice(0, 10),
			candidates: Object.fromEntries(candidates.map((candidate, i) => [`c${i}`, candidate])),
		}, questions, signal);

		const windowAnswer = res.answers.window;
		const window =
			windowAnswer?.type === "choice" && isWindow(windowAnswer.choice)
				? { choice: windowAnswer.choice as WindowId, confidence: windowAnswer.confidence }
				: { choice: "any" as const, confidence: 0 };
		const sources = {} as Record<SourceId, number>;
		for (const source of SOURCES) sources[source.id] = 0;
		if (chooseSources) {
			for (const group of asks.values()) {
				const answer = res.answers[`want_${group.id}`];
				const probability = answer?.type === "noul" ? answer.noul : 0;
				for (const id of group.sources) sources[id] = probability;
			}
		}
		const queryAnswer = res.answers.query;
		const query =
			queryAnswer?.type === "choice" && /^c\d+$/.test(queryAnswer.choice)
				? { index: Number(queryAnswer.choice.slice(1)) || 0, confidence: queryAnswer.confidence }
				: { index: 0, confidence: 1 };
		const entityAnswer = res.answers.entity;
		const entity =
			entityAnswer?.type === "choice" && /^c\d+$/.test(entityAnswer.choice)
				? { index: Number(entityAnswer.choice.slice(1)) || 0, confidence: entityAnswer.confidence }
				: query;
		const overviewAnswer = res.answers.overview;
		const overview = overviewAnswer?.type === "noul" ? overviewAnswer.noul : 0;
		return { window, sources, query, entity, overview, judge: res.provider };
	}

	async selectSpans(context: SpanContext, signal?: AbortSignal): Promise<SpanQueries> {
		if (context.sources.length === 0) return { queries: {} };
		// Sources that share a note are selected together; notes run in parallel.
		const groups = new Map<string, SourceId[]>();
		for (const source of context.sources) {
			const note = sourceNote(source);
			groups.set(note, [...(groups.get(note) ?? []), source]);
		}
		const scopes = context.sources.flatMap((source) => sourceScopes(source));
		const phrases = wordSpans(context.request, (span) => mentionsScope(span, scopes));
		const picks = await Promise.all(
			[...groups].map(async ([note, sources]) => {
				try {
					return { sources, query: await this.choose(context, note, phrases, signal) };
				} catch (error) {
					if (error instanceof Error && error.name === "AbortError") throw error;
					console.warn(`[judge] span selection failed for ${sources.join(",")}: ${error instanceof Error ? error.message : String(error)}`);
					return { sources, query: undefined };
				}
			}),
		);
		const queries: SpanQueries["queries"] = {};
		for (const pick of picks) {
			const query = pick.query?.trim();
			if (query) for (const source of pick.sources) queries[source] = query;
		}
		return { queries };
	}

	private async choose(context: SpanContext, note: string, candidates: string[], signal?: AbortSignal): Promise<string | undefined> {
		if (candidates.length < 2) return candidates[0];
		const criteria = Object.fromEntries(candidates.map((value, i) => [`c${i}`, value]));
		// The candidates ride only in the choice's criteria; repeating them in the
		// state as well doubled the payload without adding information.
		const res = await systemOne(
			this.config,
			{
				fullRequest: context.request,
				appliedEngines: context.sources,
				appliedTimeRange: context.timeRange ?? null,
			},
			{
				span: {
					type: "choice",
					instructions: `Select ONE coherent original-text span as the best literal search query for this engine. ${note} The engines in appliedEngines and the appliedTimeRange are already applied as search parameters: do not select platform names or time phrases as keywords. Prefer the shortest complete subject-and-task phrase that can retrieve the intended source. Avoid leftover request scaffolding. Never translate, invent keywords, or silently change a requested technology/entity. If no shortened candidate adequately identifies the intended subject/task, keep c0.`,
					criteria,
				},
			},
			signal,
		);
		const answer = res.answers.span;
		const index = answer?.type === "choice" && /^c\d+$/.test(answer.choice) ? Number(answer.choice.slice(1)) : -1;
		return candidates[index];
	}

	async rerank(request: string, items: RerankInput[], signal?: AbortSignal): Promise<Record<string, number>> {
		const relevance: Record<string, number> = {};
		const batchSize = this.config.providers.some((provider) => provider.provider === "typesafe") ? TYPESAFE_MAX_QUESTIONS : 40;
		const batches: RerankInput[][] = [];
		for (let i = 0; i < items.length; i += batchSize) batches.push(items.slice(i, i + batchSize));
		const responses = await Promise.all(
			batches.map((batch) => {
				const questions: Record<string, Question> = {};
				batch.forEach((_, i) => {
					// Kept short: this wording repeats once per row, so it is most of a lane's tokens.
					questions[`r${i}`] = {
						type: "noul",
						instructions: `Is \`results[${i}]\` about the subject asked for in \`request\`?`,
						criteria: {
							true: "Discusses the same subject, even briefly or as one of several topics",
							false: "About something else that only shares words, or unrelated",
						},
					};
				});
				return systemOne(
					this.config,
					{
						request,
						results: batch.map((item) => ({ source: item.source, title: item.title, snippet: clip(item.snippet, RERANK_SNIPPET_CHARS) })),
					},
					questions,
					signal,
				);
			}),
			);
		responses.forEach((res, b) => {
			batches[b]!.forEach((item, i) => {
				const answer = res.answers[`r${i}`];
				relevance[item.id] = answer?.type === "noul" ? answer.noul : 0;
			});
		});
		return relevance;
	}

	/** Distinct models the chain serves, in configured order. */
	static describe(config: JudgeConfig): { id: string; label: string; provider: ProviderId }[] {
		const options = new Map<string, { id: string; label: string; provider: ProviderId }>();
		for (const provider of config.providers) {
			const option = describeProvider(provider);
			options.set(option.id, option);
		}
		return [...options.values()];
	}

	/** A named model keeps only routes for that model. */
	static forModel(config: JudgeConfig, model: string): ProviderConfig[] {
		return config.providers.filter((provider) => describeProvider(provider).id === model);
	}
}

function isWindow(value: string): value is WindowId {
	return WINDOWS.some((window) => window.id === value);
}

function sourceNote(id: SourceId): string {
	return SOURCES.find((source) => source.id === id)?.note ?? "";
}

function sourceScopes(id: SourceId): readonly string[] {
	return SOURCES.find((source) => source.id === id)?.scopeNames ?? [];
}

export function describeProvider(config: ProviderConfig): { id: string; label: string; provider: ProviderId } {
	if (config.provider === "clef" || config.provider === "clef-flash") {
		return { id: config.provider, label: DISPLAY_NAME[config.provider], provider: config.provider };
	}
	if (config.provider === "openai") {
		const name = config.model ?? OPENAI_MODEL;
		return name === OPENAI_MODEL
			? { id: OPENAI_MODEL, label: DISPLAY_NAME.openai, provider: "openai" }
			: { id: `model:${encodeURIComponent(name)}`, label: name, provider: "openai" };
	}
	const builtIn = config.provider === "typesafe" ? TYPESAFE_MODEL : config.provider === "vercel" ? VERCEL_MODEL : CLOUDFLARE_MODEL;
	const name = ("model" in config ? config.model : undefined) ?? builtIn;
	if (["jev", "jev-latest", "typesafe-ai/jev", "typesafe/jev"].includes(name)) {
		return { id: "jev", label: "Jev", provider: config.provider };
	}
	return { id: `model:${encodeURIComponent(name)}`, label: name, provider: config.provider };
}
