/**
 * One real search through the pipeline, for checking the engines by hand:
 *
 *   node scripts/search-once.ts "query" [vertical] [window] [page]
 *
 * Reads the backend address and key from .dev.vars, like `cf dev` does.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HeuristicJudge } from "../src/judge/heuristic.ts";
import { runSearch } from "../src/pipeline.ts";
import { memoryLaneCache } from "../src/search/cache.ts";
import { isWindowId } from "../src/search/sources.ts";

function vars(path: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
		const at = line.indexOf("=");
		if (at > 0) out[line.slice(0, at).trim()] = line.slice(at + 1).trim().replace(/^"(.*)"$/, "$1");
	}
	return out;
}

const [query = "cloudflare workers", vertical, window, page] = process.argv.slice(2);
const secrets = vars(fileURLToPath(new URL("../.dev.vars", import.meta.url)));
if (!secrets.SEARXNG_KEY) throw new Error("SEARXNG_KEY is missing from .dev.vars");

const started = Date.now();
const out = await runSearch(
	{
		judge: new HeuristicJudge(),
		searxng: { url: secrets.SEARXNG_URL || "https://s-api.xmzf.space", key: secrets.SEARXNG_KEY },
		cache: memoryLaneCache(),
	},
	{ request: query, vertical, window: isWindowId(window) ? window : undefined, page: Number(page) || 1, safeSearch: 0 },
);

console.log(`query: ${out.request}`);
console.log(`window ${out.window} | vertical ${out.vertical} | language ${out.language} | intent ${out.intentMs} ms | total ${out.totalMs} ms (wall ${Date.now() - started} ms)`);
console.log(`queries: ${Object.entries(out.queries).map(([source, text]) => `${source}="${text}"`).join("  ")}`);
for (const lane of out.lanes) {
	const status = lane.error ? `ERROR ${lane.error.reason}: ${lane.error.message}` : `${lane.items.length} items`;
	console.log(`  ${lane.source.padEnd(13)} ${status} (search ${lane.searchMs} ms, score ${lane.scoreMs} ms${lane.stale ? `, ${lane.stale} stale` : ""})`);
}
if (out.meta.failed.length > 0) console.log(`engines that did not answer: ${out.meta.failed.map((f) => f.engine).join(", ")}`);
if (out.meta.unavailable.length > 0) console.log(`unavailable: ${out.meta.unavailable.join(", ")}`);
if (out.meta.corrections.length > 0) console.log(`corrections: ${out.meta.corrections.join(", ")}`);
if (out.meta.suggestions.length > 0) console.log(`suggestions: ${out.meta.suggestions.join(", ")}`);
console.log(`--- ${out.items.length} distinct items`);
for (const item of out.items.slice(0, 12)) {
	const score = item.ranked ? item.relevance.toFixed(2) : "----";
	console.log(`  [${score}] (${item.source}/${item.kind}) ${item.title.slice(0, 90)}\n         ${item.url.slice(0, 110)}`);
}
