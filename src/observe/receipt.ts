/** The end-of-task receipt and the /route explanation. Both are derived only from trace records. */
import { costOfUsage, estimatePinnedCost, type PriceTable } from "../cost/estimator.ts";
import type { Policy } from "../policy/schema.ts";
import type { TraceRecord } from "../types.ts";

export interface Receipt {
	policyVersion: string;
	calls: number;
	subtasks: number;
	/** Calls a provider refused, by kind (rate_limit, overloaded, rejected, other). */
	refusedCalls: Record<string, number>;
	/** Turns the router opened with its handoff note so a switch could be made. */
	handoffNotes: number;
	switches: number;
	/** LLM calls per model key. */
	modelMix: Record<string, number>;
	tokens: {
		uncachedInput: number;
		cacheRead: number;
		cacheWrite: number;
		output: number;
	};
	/** Share of all input tokens that the provider served from cache. */
	cacheHitRate: number | null;
	/** USD at pricing.yaml list prices. */
	listCost: {
		cachedInput: number;
		uncachedInput: number;
		output: number;
		total: number;
	};
	/** USD Pi computed from the provider's own catalog (0 on free models). */
	reportedCostUsd: number;
	pinnedModel: string;
	/** ESTIMATE, not a measurement: the same calls priced on the pinned model with an unbroken cache. */
	estimatedPinnedCostUsd: number;
}

const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

export function buildReceipt(records: TraceRecord[], policy: Policy, prices: PriceTable): Receipt {
	const done = records.filter((r) => r.actual);
	const tokens = { uncachedInput: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
	const listCost = { cachedInput: 0, uncachedInput: 0, output: 0, total: 0 };
	const modelMix: Record<string, number> = {};
	let reported = 0;
	for (const r of done) {
		const a = r.actual as NonNullable<TraceRecord["actual"]>;
		tokens.uncachedInput += a.uncachedInput;
		tokens.cacheRead += a.cacheRead;
		tokens.cacheWrite += a.cacheWrite;
		tokens.output += a.output;
		reported += a.reportedCostUsd;
		modelMix[r.chosen.model] = (modelMix[r.chosen.model] ?? 0) + 1;
		const c = costOfUsage(a, prices[r.chosen.model]);
		listCost.cachedInput += c.cachedInput;
		listCost.uncachedInput += c.uncachedInput;
		listCost.output += c.output;
		listCost.total += c.total;
	}
	const inputTotal = tokens.uncachedInput + tokens.cacheRead + tokens.cacheWrite;
	const mainCalls = done
		.filter((r) => r.level === "call")
		.map((r) => {
			const a = r.actual as NonNullable<TraceRecord["actual"]>;
			return {
				inputTotal: a.uncachedInput + a.cacheRead + a.cacheWrite,
				output: a.output,
			};
		});
	const subCalls = done
		.filter((r) => r.level === "subtask")
		.map((r) => {
			const a = r.actual as NonNullable<TraceRecord["actual"]>;
			return {
				inputTotal: a.uncachedInput + a.cacheRead + a.cacheWrite,
				output: a.output,
			};
		});
	const pinnedPrice = prices[policy.pinnedModel];
	// Sub-tasks are separate contexts: each is priced as its own cold-start conversation.
	const pinned = estimatePinnedCost(mainCalls, pinnedPrice) + subCalls.reduce((sum, c) => sum + estimatePinnedCost([c], pinnedPrice), 0);
	return {
		policyVersion: policy.version,
		calls: done.filter((r) => r.level === "call").length,
		subtasks: records.filter((r) => r.level === "subtask").length,
		refusedCalls: records.reduce<Record<string, number>>((acc, r) => {
			if (r.error) acc[r.error.kind] = (acc[r.error.kind] ?? 0) + 1;
			return acc;
		}, {}),
		handoffNotes: records.filter((r) => r.handoffNote).length,
		switches: records.filter((r) => r.level === "call" && (r.policy.action === "switch_model" || r.policy.action === "change_effort")).length,
		modelMix,
		tokens,
		cacheHitRate: inputTotal ? Math.round((tokens.cacheRead / inputTotal) * 1000) / 1000 : null,
		listCost: {
			cachedInput: round6(listCost.cachedInput),
			uncachedInput: round6(listCost.uncachedInput),
			output: round6(listCost.output),
			total: round6(listCost.total),
		},
		reportedCostUsd: round6(reported),
		pinnedModel: policy.pinnedModel,
		estimatedPinnedCostUsd: round6(pinned),
	};
}

export function formatReceipt(r: Receipt): string {
	const mix =
		Object.entries(r.modelMix)
			.map(([m, n]) => `${m} x${n}`)
			.join(", ") || "no completed calls";
	const hit = r.cacheHitRate == null ? "n/a" : `${(r.cacheHitRate * 100).toFixed(1)}%`;
	return [
		`Routing receipt (policy v${r.policyVersion})`,
		`  Model mix:       ${mix}${r.subtasks ? `  (+${r.subtasks} sub-task${r.subtasks > 1 ? "s" : ""})` : ""}`,
		`  Switches:        ${r.switches}`,
		`  Refused calls:   ${
			Object.entries(r.refusedCalls)
				.map(([kind, n]) => `${kind} x${n}`)
				.join(", ") || "none"
		}`,
		`  Cost (list):     $${r.listCost.total.toFixed(4)}  = cached input $${r.listCost.cachedInput.toFixed(4)} + uncached input $${r.listCost.uncachedInput.toFixed(4)} + output $${r.listCost.output.toFixed(4)}`,
		`  Pi catalog cost: $${r.reportedCostUsd.toFixed(4)}  (what Pi itself computed from its model catalog; a cross-check on the line above)`,
		`  Cache hit rate:  ${hit}`,
		`  ESTIMATE if pinned to ${r.pinnedModel}: $${r.estimatedPinnedCostUsd.toFixed(4)} (same calls, unbroken cache; an estimate, not a measurement)`,
	].join("\n");
}

/** Plain-words account of the latest decisions, for /route. */
export function explainRecent(records: TraceRecord[], count = 5): string {
	if (!records.length) return "No routing decisions yet in this session.";
	// Routine "stay" decisions are noise; always show changes and refusals, pad with the latest stays.
	const notable = records.filter((r) => r.policy.rule !== "stay");
	const pick = (notable.length >= count ? notable : records).slice(-count);
	return pick
		.map((r) => {
			const where = r.level === "subtask" ? "sub-task" : `call ${r.engine.input.signals.callIndex + 1}`;
			return `- ${where} [rule: ${r.policy.rule}] ${r.policy.explanation}`;
		})
		.join("\n");
}
