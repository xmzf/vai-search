import assert from "node:assert/strict";
import { test } from "node:test";
import { judgeConfig, missingCredentials } from "../src/judge/config.ts";
import { configuredModels, selectModel } from "../src/judge/judge.ts";

test("no credentials means no model, which is a valid state", () => {
	assert.equal(judgeConfig({}), undefined);
	assert.equal(judgeConfig(undefined), undefined);
	assert.deepEqual(missingCredentials({}), ["TYPESAFE_API_KEY"]);
});

test("providers are chained in the order listed, each once", () => {
	const config = judgeConfig({
		JEV_PROVIDERS: "cloudflare, typesafe, openai-decisions, typesafe",
		TYPESAFE_API_KEY: "ts-key",
		OPENAI_API_KEY: "oa-key",
		OPENAI_DECISIONS_MODEL: "gpt-x",
		AI: { run: async () => ({}) },
	});
	assert.ok(config);
	assert.deepEqual(
		config.providers.map((provider) => provider.provider),
		["cloudflare", "typesafe", "openai"],
	);
	assert.deepEqual(config.providers[1], { provider: "typesafe", apiKey: "ts-key", baseUrl: undefined, model: undefined });
	assert.deepEqual(missingCredentials({ JEV_PROVIDERS: "clef,typesafe" }), ["the AI binding in cloudflare.config.ts", "TYPESAFE_API_KEY"]);
});

test("an empty string is not a key, and a binding without run is not a binding", () => {
	assert.equal(judgeConfig({ TYPESAFE_API_KEY: "" }), undefined);
	assert.equal(judgeConfig({ JEV_PROVIDERS: "cloudflare", AI: { run: "yes" } }), undefined);
	assert.equal(judgeConfig({ JEV_PROVIDERS: "vercel", AI_GATEWAY_API_KEY: "   " }), undefined);
});

test("the unset placeholder is not a Jev credential", () => {
	const ai = { run: async () => ({}) };
	const config = judgeConfig({ JEV_PROVIDERS: "typesafe,clef", TYPESAFE_API_KEY: "unset", AI: ai });
	assert.ok(config);
	assert.deepEqual(config.providers.map((provider) => provider.provider), ["clef"]);
	assert.deepEqual(missingCredentials({ JEV_PROVIDERS: "typesafe", TYPESAFE_API_KEY: "unset" }), ["TYPESAFE_API_KEY"]);
});

test("a provider nobody has heard of is a configuration error", () => {
	assert.throws(() => judgeConfig({ JEV_PROVIDERS: "typesafe,wat" }), /unknown provider "wat"/);
});

test("models are listed and a named model narrows the chain to its routes", () => {
	const config = judgeConfig({ JEV_PROVIDERS: "typesafe,openai", TYPESAFE_API_KEY: "ts", OPENAI_API_KEY: "oa" });
	assert.ok(config);
	assert.deepEqual(configuredModels(config).map((model) => model.id), ["jev", "gpt-6-luna"]);
	assert.equal(selectModel(config, "auto"), config);
	assert.equal(selectModel(config, "unknown-model"), config);
	assert.deepEqual(selectModel(config, "jev")?.providers.map((provider) => provider.provider), ["typesafe"]);
});
