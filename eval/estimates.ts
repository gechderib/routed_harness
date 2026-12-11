/**
 * Checks every logged estimate against what the provider reported afterwards.
 *
 *   npm run estimates -- traces/best            (a folder: all decisions-*.jsonl below it)
 *   npm run estimates -- file.jsonl [--md out.md]
 *
 * For each completed call it compares the price the router estimated BEFORE the call (the price of
 * the option it took: staying or switching) with the price of the tokens the provider reported
 * AFTER it, both at list prices. The input side is also compared on its own, because the output
 * length of a call is not known in advance and would otherwise hide how well the prefix, cache
 * state and prices were estimated.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { costOfUsage } from "../src/cost/estimator.ts";
import { parsePolicy, parsePricing } from "../src/policy/schema.ts";
import { median } from "../src/signals/state.ts";
import type { TraceRecord } from "../src/types.ts";

const root = new URL("../", import.meta.url).pathname;
const policy = parsePolicy(readFileSync(join(root, "policy.yaml"), "utf8"));
const prices = parsePricing(readFileSync(join(root, "pricing.yaml"), "utf8"), policy);

const args = process.argv.slice(2);
const mdOut = args.includes("--md") ? args[args.indexOf("--md") + 1] : null;
const inputs = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--md");
if (!inputs.length) {
	console.error("usage: npm run estimates -- <folder or decisions-*.jsonl>... [--md out.md]");
	process.exit(2);
}

const files = (p: string, direct = true): string[] => {
	if (!existsSync(p)) return [];
	if (statSync(p).isDirectory()) return readdirSync(p).flatMap((n) => files(join(p, n), false));
	// A file named on the command line is taken as given; inside a folder only decision traces count.
	return p.endsWith(".jsonl") && (direct || p.includes("decisions-")) ? [p] : [];
};

const records = inputs
	.flatMap((p) => files(p))
	.flatMap((f) =>
		readFileSync(f, "utf8")
			.split("\n")
			.filter(Boolean)
			.map((l) => JSON.parse(l) as TraceRecord),
	);

const usd = (x: number) => `$${x.toFixed(4)}`;
const pct = (x: number) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(0)}%`;

interface Row {
	label: string;
	rule: string;
	predicted: number;
	actual: number;
	predictedInput: number;
	actualInput: number;
	warmPredicted: boolean;
	cacheReadActual: number;
}
const rows: Row[] = [];
for (const r of records) {
	if (r.level !== "call" || !r.actual) continue;
	const price = prices[r.chosen.model];
	if (!price) continue;
	const e = r.estimate;
	const predicted = r.policy.action === "stay" ? e.stayUsd : e.switchUsd;
	if (predicted == null) continue;
	const c = costOfUsage(r.actual, price);
	const predictedInput = predicted - (e.expectedOutputTokens * price.output) / 1e6;
	rows.push({
		label: `${r.taskId ?? r.session.slice(0, 8)}#${r.seq} ${r.policy.action}`,
		rule: r.policy.rule,
		predicted,
		actual: c.total,
		predictedInput,
		actualInput: c.cachedInput + c.uncachedInput,
		warmPredicted: e.cacheWarm,
		cacheReadActual: r.actual.cacheRead,
	});
}
if (!rows.length) {
	console.error("No completed calls with estimates found.");
	process.exit(1);
}

const rel = (p: number, a: number) => (a > 0 ? (p - a) / a : 0);
const absMedian = (f: (r: Row) => number) => median(rows.map((r) => Math.round(Math.abs(f(r)) * 1000))) ?? 0;
const out: string[] = [];
out.push("# Estimate against reported usage", "");
out.push(`${rows.length} completed calls, priced at list prices (pricing.yaml, policy v${policy.version}). Error = (estimate - reported) / reported.`, "");
out.push(`- Median absolute error, whole call: ${(absMedian((r) => rel(r.predicted, r.actual)) / 10).toFixed(0)}%`);
out.push(`- Median absolute error, input side only: ${(absMedian((r) => rel(r.predictedInput, r.actualInput)) / 10).toFixed(0)}%`);
const warm = rows.filter((r) => r.warmPredicted);
const wrongWarm = warm.filter((r) => r.cacheReadActual === 0);
out.push(`- Calls estimated as warm cache: ${warm.length}; of those the provider reported no cached tokens on ${wrongWarm.length}.`);
const cold = rows.filter((r) => !r.warmPredicted);
const wrongCold = cold.filter((r) => r.cacheReadActual > 0);
out.push(`- Calls estimated as cold cache: ${cold.length}; of those the provider reported cached tokens on ${wrongCold.length}.`, "");
out.push("| Call | Rule | Estimated | Reported | Error | Input only: estimated | reported | Error |", "|---|---|---|---|---|---|---|---|");
for (const r of rows) {
	out.push(
		`| ${r.label} | ${r.rule} | ${usd(r.predicted)} | ${usd(r.actual)} | ${pct(rel(r.predicted, r.actual))} | ${usd(r.predictedInput)} | ${usd(r.actualInput)} | ${pct(rel(r.predictedInput, r.actualInput))} |`,
	);
}

const switches = records.filter((r) => r.level === "call" && r.policy.action === "switch_model" && r.actual);
if (switches.length) {
	out.push("", "## Switches", "", "| Call | From to | Stay estimate | Switch estimate | Payback | Reported cost of that call |", "|---|---|---|---|---|---|");
	for (const r of switches) {
		const e = r.estimate;
		const payback = e.paybackCalls == null ? "never" : e.paybackCalls === 0 ? "none needed" : `${e.paybackCalls} calls`;
		const c = costOfUsage(r.actual as NonNullable<TraceRecord["actual"]>, prices[r.chosen.model]);
		out.push(
			`| ${r.taskId ?? r.session.slice(0, 8)}#${r.seq} | ${r.previous?.model} to ${r.chosen.model} | ${usd(e.stayUsd ?? 0)} | ${usd(e.switchUsd)} | ${payback} | ${usd(c.total)} |`,
		);
	}
	out.push(
		"",
		"A switch to a dearer model is a step up for quality, not a saving: its payback column says how many later calls a cheaper model would need, and is `never` when the candidate is not cheaper per call.",
	);
}
const text = `${out.join("\n")}\n`;
if (mdOut) writeFileSync(mdOut, text);
console.log(text);
