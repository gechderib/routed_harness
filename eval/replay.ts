/**
 * Replays trace files through the current policy, with no Pi and no network.
 *
 *   npm run replay -- traces/best/<task>/decisions-*.jsonl [--explain <seq>]
 *
 * Each trace line holds everything the policy was given (signals, the engine's advice, the model in
 * use, why Pi asked). This feeds those back into decide() and checks that the same model, effort
 * and rule come out. A mismatch means policy.yaml or the policy code changed since the run.
 */
import { readFileSync } from "node:fs";
import { decide, type RouteReason } from "../src/policy/decide.ts";
import { parsePolicy, parsePricing } from "../src/policy/schema.ts";
import type { TraceRecord } from "../src/types.ts";

const root = new URL("../", import.meta.url);
const policy = parsePolicy(readFileSync(new URL("policy.yaml", root), "utf8"));
const prices = parsePricing(readFileSync(new URL("pricing.yaml", root), "utf8"), policy);

const args = process.argv.slice(2);
const explainAt = args.includes("--explain") ? Number(args[args.indexOf("--explain") + 1]) : null;
const files = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--explain");
if (!files.length) {
	console.error("usage: npm run replay -- <decisions-*.jsonl>... [--explain <seq>]");
	process.exit(2);
}

const OLDER_TRACE_DEFAULTS = { providerFailure: null, lastRefusal: null, callsOnCurrentModel: 0, lastCachedInputTokens: null };

let checked = 0;
let same = 0;
let otherVersion = 0;
for (const file of files) {
	const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
	for (const line of lines) {
		const r = JSON.parse(line) as TraceRecord;
		if (r.level !== "call") continue; // sub-tasks are routed by two fixed rules, not by decide()
		if (r.policy.version !== policy.version) otherVersion++;
		const { decision, estimate } = decide({
			policy,
			prices,
			// Fields added after a trace was recorded get the value that changes nothing.
			signals: { ...OLDER_TRACE_DEFAULTS, ...r.engine.input.signals },
			current: r.previous,
			advice: r.engine.output,
			reason: r.reason as RouteReason,
			turnOpen: r.turnOpen,
		});
		checked++;
		const ok = decision.choice.model === r.chosen.model && decision.choice.effort === r.chosen.effort && decision.rule === r.policy.rule;
		if (ok) same++;
		else
			console.log(
				`DIFFERENT ${file} seq ${r.seq}: recorded ${r.chosen.model}/${r.chosen.effort} [${r.policy.rule}], replay ${decision.choice.model}/${decision.choice.effort} [${decision.rule}]`,
			);
		if (explainAt === r.seq) {
			console.log(`seq ${r.seq} (${r.reason}) policy v${r.policy.version}`);
			console.log(`  engine ${r.engine.name}: ${r.engine.output.model}/${r.engine.output.effort}, confidence ${r.engine.output.confidence}: ${r.engine.output.reason}`);
			console.log(`  rules fired: ${decision.rulesFired.join(" -> ") || "(none)"}`);
			console.log(`  estimate: stay $${estimate.stayUsd ?? "n/a"} vs switch $${estimate.switchUsd} (${estimate.cacheState}); prefix ${estimate.prefixTokens} tokens`);
			console.log(`  decision: ${decision.explanation}`);
			if (r.actual)
				console.log(
					`  actual: ${r.actual.uncachedInput} uncached + ${r.actual.cacheRead} cache-read + ${r.actual.cacheWrite} cache-write input, ${r.actual.output} output, $${r.actual.listCostUsd} at list price`,
				);
			if (r.error) console.log(`  provider refused: ${r.error.kind}: ${r.error.message}`);
		}
	}
}
console.log(`${same}/${checked} decisions reproduced by policy v${policy.version}${otherVersion ? ` (${otherVersion} were recorded under another policy version)` : ""}`);
process.exit(same === checked ? 0 : 1);
