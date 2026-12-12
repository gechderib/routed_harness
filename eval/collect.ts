/**
 * Turns Harbor's run folders into the results table. No number is typed by hand.
 *
 *   npm run collect                         reads runs/, writes RESULTS.md, runs/summary.json, traces/
 *   npm run collect -- --runs .scratch/runs --out .scratch/results
 *
 * For every configuration (one Harbor job folder: runs/A, runs/B, runs/best) and every task:
 *   - pass or fail comes from Harbor's verifier (result.json),
 *   - tokens come from Pi's own session file, the same source for all three configurations,
 *   - cost is those tokens at the list prices in pricing.yaml (src/cost/estimator.ts),
 *   - for the routed configuration, the router's trace is copied to traces/ with the outcome filled in.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { costOfUsage } from "../src/cost/estimator.ts";
import { parsePolicy, parsePricing } from "../src/policy/schema.ts";
import { median } from "../src/signals/state.ts";
import type { TraceRecord } from "../src/types.ts";

const root = new URL("../", import.meta.url).pathname;
const arg = (name: string, fallback: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const runsDir = arg("--runs", join(root, "runs"));
const outDir = arg("--out", root);
const policy = parsePolicy(readFileSync(join(root, "policy.yaml"), "utf8"));
const prices = parsePricing(readFileSync(join(root, "pricing.yaml"), "utf8"), policy);

interface Call {
	modelKey: string | null;
	uncachedInput: number;
	cacheRead: number;
	cacheWrite: number;
	output: number;
	latencyMs: number | null;
}
interface Pace {
	atMs: number;
	waitedMs: number;
}
interface Task {
	task: string;
	trialDir: string;
	passed: boolean;
	error: string | null;
	wallClockSec: number | null;
	calls: Call[];
	refusedCalls: number;
	/** Seconds this task spent holding requests back for a provider's per-minute limit (pace.jsonl). */
	pacedSec: number;
	switches: number;
	subtasks: number;
	cost: { cachedInput: number; uncachedInput: number; output: number; total: number };
	unpricedCalls: number;
}

const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const isDir = (path: string) => existsSync(path) && statSync(path).isDirectory();
const walk = (dir: string): string[] => (isDir(dir) ? readdirSync(dir).flatMap((n) => (isDir(join(dir, n)) ? walk(join(dir, n)) : [join(dir, n)])) : []);
const seconds = (t: { started_at?: string; finished_at?: string } | null | undefined) =>
	t?.started_at && t?.finished_at ? (Date.parse(t.finished_at) - Date.parse(t.started_at)) / 1000 : null;
const keyOf = (provider: unknown, model: unknown) => policy.pool.find((m) => m.provider === provider && m.id === model)?.key ?? null;

/** Every LLM call Pi recorded in a session file, refused calls counted apart. */
function readSession(file: string, paces: Pace[]): { calls: Call[]; refused: number } {
	// Time a request was held back for a rate limit is not the model's latency: take it out.
	const pacedBetween = (fromMs: number, toMs: number) => paces.reduce((n, p) => (p.atMs > fromMs && p.atMs <= toMs ? n + p.waitedMs : n), 0);
	const calls: Call[] = [];
	let refused = 0;
	let previousEntryMs: number | null = null;
	for (const line of readFileSync(file, "utf8").split("\n")) {
		if (!line.trim()) continue;
		// biome-ignore lint/suspicious/noExplicitAny: session entries are untyped JSON written by Pi
		let e: Record<string, any>;
		try {
			e = JSON.parse(line);
		} catch {
			continue;
		}
		const entryMs = typeof e.timestamp === "string" ? Date.parse(e.timestamp) : null;
		const m = e.type === "message" ? e.message : null;
		// Assistant messages are LLM calls. `usage` and `compaction` entries are LLM calls outside the conversation.
		const usage = m?.role === "assistant" ? m.usage : e.type === "usage" || e.type === "compaction" ? e.usage : null;
		if (m?.role === "assistant" && m.stopReason === "error") refused++;
		else if (usage) {
			calls.push({
				modelKey: keyOf(m?.provider ?? e.provider, m?.model ?? e.model),
				uncachedInput: usage.input ?? 0,
				cacheRead: usage.cacheRead ?? 0,
				cacheWrite: usage.cacheWrite ?? 0,
				output: usage.output ?? 0,
				// From the entry before (the user message or tool result that triggered the call) to the stored answer.
				latencyMs: m?.role === "assistant" && entryMs != null && previousEntryMs != null ? Math.max(0, entryMs - previousEntryMs - pacedBetween(previousEntryMs, entryMs)) : null,
			});
		}
		if (entryMs != null) previousEntryMs = entryMs;
	}
	return { calls, refused };
}

function readTask(trialDir: string, config: string): Task | null {
	const resultFile = join(trialDir, "result.json");
	if (!existsSync(resultFile)) return null;
	const result = readJson(resultFile);
	const rewards: Record<string, number> = result.verifier_result?.rewards ?? {};
	const reward = rewards.reward ?? Math.min(...Object.values(rewards), Number.POSITIVE_INFINITY);
	const passed = Number.isFinite(reward) && reward >= 1;
	const task = String(result.task_name ?? basename(trialDir)).replace(/^.*\//, "");

	const files = walk(join(trialDir, "agent"));
	const sessions = files.filter((f) => f.includes("/sessions/") && f.endsWith(".jsonl"));
	const calls: Call[] = [];
	let refusedCalls = 0;
	const paces: Pace[] = files
		.filter((f) => basename(f) === "pace.jsonl")
		.flatMap((f) => readFileSync(f, "utf8").split("\n").filter(Boolean))
		.map((l) => JSON.parse(l) as Pace);
	for (const s of sessions) {
		const r = readSession(s, paces);
		calls.push(...r.calls);
		refusedCalls += r.refused;
	}

	// The routed configuration: copy the router's trace next to the results, with the outcome filled in.
	let switches = 0;
	let subtasks = 0;
	const routerFiles = files.filter((f) => f.includes("/router/") && (config === "best" || basename(f) === "pace.jsonl"));
	if (routerFiles.length) {
		const dest = join(outDir, "traces", config, task);
		mkdirSync(dest, { recursive: true });
		for (const f of routerFiles) {
			if (!basename(f).startsWith("decisions-")) {
				copyFileSync(f, join(dest, basename(f)));
				continue;
			}
			const records = readFileSync(f, "utf8")
				.split("\n")
				.filter(Boolean)
				.map((l) => JSON.parse(l) as TraceRecord);
			for (const r of records) {
				r.outcome = passed ? "passed" : "failed";
				if (r.level === "call" && (r.policy.action === "switch_model" || r.policy.action === "change_effort")) switches++;
				// A sub-task runs in its own Pi process with no session file: its usage is only in the trace.
				if (r.level === "subtask") {
					subtasks++;
					if (r.actual)
						calls.push({
							modelKey: r.chosen.model,
							uncachedInput: r.actual.uncachedInput,
							cacheRead: r.actual.cacheRead,
							cacheWrite: r.actual.cacheWrite,
							output: r.actual.output,
							latencyMs: null,
						});
				}
			}
			writeFileSync(join(dest, basename(f)), `${records.map((r) => JSON.stringify(r)).join("\n")}\n`);
		}
	}

	const cost = { cachedInput: 0, uncachedInput: 0, output: 0, total: 0 };
	let unpricedCalls = 0;
	for (const c of calls) {
		if (!c.modelKey) {
			unpricedCalls++;
			continue;
		}
		const p = costOfUsage(c, prices[c.modelKey]);
		cost.cachedInput += p.cachedInput;
		cost.uncachedInput += p.uncachedInput;
		cost.output += p.output;
		cost.total += p.total;
	}
	return {
		task,
		trialDir: relative(root, trialDir),
		passed,
		error: result.exception_info?.exception_type ?? null,
		wallClockSec: seconds(result.agent_execution),
		calls,
		refusedCalls,
		pacedSec: Math.round(paces.reduce((n, p) => n + p.waitedMs, 0) / 1000),
		switches,
		subtasks,
		cost,
		unpricedCalls,
	};
}

const usd = (x: number) => `$${x.toFixed(4)}`;
const ORDER = ["A", "B", "best"];
const rank = (name: string) => (ORDER.includes(name) ? ORDER.indexOf(name) : ORDER.length);
const configs = (isDir(runsDir) ? readdirSync(runsDir) : []).filter((n) => isDir(join(runsDir, n))).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));

// HELDOUT.md is the list this report must cover: every id, for every configuration, and no other task.
const heldoutFile = arg("--heldout", join(root, "HELDOUT.md"));
// One id per line, as the first word: "id", "- id", "- `id`" or "id: link" (the form the program team sent).
const heldoutIds = (text: string) => text.split("\n").flatMap((line) => line.match(/^\s*(?:[-*]\s+)?`?([\w.-]+__[\w.-]+)`?(?::|\s|$)/)?.[1] ?? []);
const heldout = existsSync(heldoutFile) ? [...new Set(heldoutIds(readFileSync(heldoutFile, "utf8")))].sort() : null;
const problems: string[] = [];
if (!heldout) problems.push("HELDOUT.md was not found or lists no task ids, so completeness could not be checked.");

interface Summary {
	passed: number;
	total: number;
	finished: number;
	missing: string[];
	cost: Task["cost"];
	cacheHitRate: number | null;
	medianLatencyMs: number | null;
	medianWallClockSec: number | null;
	switches: number;
	refusedCalls: number;
	modelMix: Record<string, number>;
	tasks: (Omit<Task, "calls"> & { llmCalls: number })[];
}
const summary: Record<string, Summary> = {};
/** True when any request in any configuration was held back for a rate limit (free-tier keys). */
let paced = false;
const rows: string[] = [];
const notes: string[] = [];
for (const config of configs) {
	const jobDir = join(runsDir, config);
	const found = readdirSync(jobDir)
		.map((n) => join(jobDir, n))
		.filter(isDir)
		.map((d) => readTask(d, config))
		.filter((t): t is Task => t !== null)
		.sort((a, b) => a.task.localeCompare(b.task));
	const tasks = heldout ? found.filter((t) => heldout.includes(t.task)) : found;
	const extra = found.filter((t) => !tasks.includes(t)).map((t) => t.task);
	const missing = heldout ? heldout.filter((id) => !tasks.some((t) => t.task === id)) : [];
	if (extra.length) problems.push(`${config}: ${extra.length} finished task(s) are not in HELDOUT.md and are left out of every figure: ${extra.join(", ")}.`);
	if (missing.length) problems.push(`${config}: ${missing.length} of ${heldout?.length} held-out ids have no finished run and count as not passed: ${missing.join(", ")}.`);
	if (!tasks.length) continue;

	const passed = tasks.filter((t) => t.passed).length;
	const sum = (f: (t: Task) => number) => tasks.reduce((a, t) => a + f(t), 0);
	const cost = { cachedInput: sum((t) => t.cost.cachedInput), uncachedInput: sum((t) => t.cost.uncachedInput), output: sum((t) => t.cost.output), total: sum((t) => t.cost.total) };
	const allCalls = tasks.flatMap((t) => t.calls);
	const input = allCalls.reduce((a, c) => a + c.uncachedInput + c.cacheRead + c.cacheWrite, 0);
	const cacheRead = allCalls.reduce((a, c) => a + c.cacheRead, 0);
	const latency = median(allCalls.flatMap((c) => (c.latencyMs != null ? [c.latencyMs] : [])));
	const wall = median(tasks.flatMap((t) => (t.wallClockSec != null ? [Math.round(t.wallClockSec)] : [])));
	const per = (x: number) => (passed ? usd(x / passed) : "n/a");
	const mix: Record<string, number> = {};
	for (const c of allCalls) mix[c.modelKey ?? "unknown"] = (mix[c.modelKey ?? "unknown"] ?? 0) + 1;

	rows.push(
		`| ${config} | ${passed}/${heldout ? heldout.length : tasks.length} | ${per(cost.total)} | ${per(cost.cachedInput)} | ${per(cost.uncachedInput)} | ${per(cost.output)} | ${input ? `${((cacheRead / input) * 100).toFixed(1)}%` : "n/a"} | ${latency != null ? `${(latency / 1000).toFixed(1)} s` : "n/a"} | ${wall != null ? `${wall} s` : "n/a"} | ${sum((t) => t.switches)} |`,
	);
	if (sum((t) => t.pacedSec) > 0) paced = true;
	const refused = sum((t) => t.refusedCalls);
	const unpriced = sum((t) => t.unpricedCalls);
	const errors = tasks.filter((t) => t.error).length;
	notes.push(
		`- **${config}**: ${allCalls.length} LLM calls (${Object.entries(mix)
			.map(([k, n]) => `${k} ${n}`)
			.join(
				", ",
			)}); total cost ${usd(cost.total)}; ${refused} calls refused by a provider; ${sum((t) => t.pacedSec) ? `${sum((t) => t.pacedSec)} s spent waiting for rate limits; ` : ""}${sum((t) => t.subtasks)} sub-tasks; ${errors} tasks ended with a Harbor error${unpriced ? `; ${unpriced} calls on a model outside the price table are NOT in the cost` : ""}.`,
	);
	summary[config] = {
		passed,
		total: heldout ? heldout.length : tasks.length,
		finished: tasks.length,
		missing,
		cost,
		cacheHitRate: input ? cacheRead / input : null,
		medianLatencyMs: latency,
		medianWallClockSec: wall,
		switches: sum((t) => t.switches),
		refusedCalls: refused,
		modelMix: mix,
		tasks: tasks.map(({ calls, ...t }) => ({ ...t, llmCalls: calls.length })),
	};
}

if (!rows.length) {
	console.error(`No finished Harbor trials found under ${runsDir}. Run eval/run.sh first.`);
	process.exit(1);
}

const worse: string[] = [];
const A = summary.A;
const Best = summary.best;
const B = summary.B;
if (!A || !B || !Best) problems.push(`Configurations present: ${Object.keys(summary).join(", ") || "none"}; the report needs A, B and best.`);
if (A && Best) {
	const perPassed = (s: { cost: { total: number }; passed: number }) => (s.passed ? s.cost.total / s.passed : null);
	const a = perPassed(A);
	const b = perPassed(Best);
	if (Best.passed < A.passed) worse.push(`Best passed ${Best.passed} tasks and A passed ${A.passed}: Best passed fewer.`);
	else if (Best.passed > A.passed) worse.push(`Best passed ${Best.passed} tasks and A passed ${A.passed}.`);
	else worse.push(`Best and A both passed ${A.passed} of ${A.total}.`);
	if (a != null && b != null)
		worse.push(b > a ? `Best cost more per passed task than A (${usd(b)} against ${usd(a)}).` : `Best cost less per passed task than A (${usd(b)} against ${usd(a)}).`);
	else if (a == null && b != null) worse.push("A passed no task, so it has no cost per passed task to compare.");
	else if (a != null && b == null) worse.push("Best passed no task, so it has no cost per passed task; A passed some.");
	const lat = (s: { medianLatencyMs: number | null }) => s.medianLatencyMs;
	if (lat(A) != null && lat(Best) != null)
		worse.push(
			`Median latency per LLM call: Best ${((lat(Best) as number) / 1000).toFixed(1)} s, A ${((lat(A) as number) / 1000).toFixed(1)} s${(lat(Best) as number) > (lat(A) as number) ? " (Best was slower)" : ""}.`,
		);
	if (A.medianWallClockSec != null && Best.medianWallClockSec != null)
		worse.push(
			`Median wall-clock per task: Best ${Best.medianWallClockSec} s, A ${A.medianWallClockSec} s${Best.medianWallClockSec > A.medianWallClockSec ? " (Best was slower)" : ""}.`,
		);
	const lostByBest = A.tasks.filter((t) => t.passed && !Best.tasks.find((x) => x.task === t.task)?.passed).map((t) => t.task);
	worse.push(lostByBest.length ? `Tasks A passed and Best did not: ${lostByBest.join(", ")}.` : "There is no task that A passed and Best did not.");
}

if (!worse.length) worse.push("Not available: this needs finished runs of both A and best.");

const md = [
	"# Results",
	"",
	"Written by `npm run collect` from the files under `runs/`. Do not edit by hand.",
	"",
	...(problems.length ? ["> **Incomplete or inconsistent:**", ...problems.map((p) => `> - ${p}`), ""] : []),
	"| Config | Passed | Cost per passed task | of which cached input | uncached input | output | Cache hit rate | Median latency per LLM call | Median wall-clock per task | Switches |",
	"|---|---|---|---|---|---|---|---|---|---|",
	...rows,
	"",
	`**A** = Pi pinned to \`${policy.pinnedModel}\`, no plugin. **B** = Pi pinned to \`${policy.routable[0].key}\`, no plugin. **best** = Pi with the routed-harness plugin, policy v${policy.version}.`,
	"",
	"How to read it:",
	"",
	"- **Cost** is tokens reported by the provider, multiplied by the list prices in `pricing.yaml`. The Gemini models ran on a paid key (prepaid credit) and the Groq backup on its free tier; the figures are list prices, not an invoice.",
	"- **Cost per passed task** is the configuration's whole cost, failed tasks included, divided by the tasks it passed.",
	"- **Cache hit rate** is cache-read input tokens divided by all input tokens.",
	...(paced
		? [
				"- **Rate limits**: requests were held back to stay under the per-minute limits in `pricing.yaml` (`rate_limit`), by the same code in all three configurations (`src/pace.ts`); the seconds waited are listed per configuration below and are taken out of latency, not out of wall-clock.",
			]
		: []),
	"- **Latency** is measured from Pi's session file: from the message that triggered a call to its stored answer.",
	"- **Wall-clock** is Harbor's agent execution time per task.",
	"- **Switches** counts every change of model and every change of effort on the same model.",
	"- One run per task and configuration: small differences are within noise.",
	"",
	"## Where Best did worse than A",
	"",
	...worse.map((w) => `- ${w}`),
	"",
	"## Per configuration",
	"",
	...notes,
	"",
	"## Per held-out task",
	"",
	"Each cell: result, cost, LLM calls, wall-clock, switches.",
	"",
	"| Task | A | B | best |",
	"|---|---|---|---|",
	...(heldout ?? []).map((id) => {
		const cell = (config: string) => {
			const t = summary[config]?.tasks.find((x) => x.task === id);
			if (!t) return "not run";
			return `${t.passed ? "pass" : "fail"}, ${usd(t.cost.total)}, ${t.llmCalls} calls, ${Math.round(t.wallClockSec ?? 0)} s, ${t.switches} switches`;
		};
		return `| \`${id}\` | ${cell("A")} | ${cell("B")} | ${cell("best")} |`;
	}),
	"",
	"The same figures are in `runs/summary.json`. Router decisions for **best** are in `traces/best/<task>/`.",
	"",
].join("\n");

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "RESULTS.md"), md);
writeFileSync(join(outDir === root ? runsDir : outDir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
console.log(md);
