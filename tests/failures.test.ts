import { describe, expect, it } from "vitest";
import { HeuristicEngine } from "../src/engines/heuristic.ts";
import { decide } from "../src/policy/decide.ts";
import { Router } from "../src/router.ts";
import { classifyFailure } from "../src/signals/failures.ts";
import type { TraceRecord } from "../src/types.ts";
import { advice, policy, prices, signals } from "./helpers.ts";

// Error texts copied from eval/probes/results/ (8 December 2026).
const QUOTA = "429 Quota exceeded: generate_content_free_tier_requests, limit: 5 per minute, model: gemini-4-hydrogen";
const BUSY = "503 This model is currently experiencing high demand";
const SIGNATURE = '{"error":{"code":400,"message":"Function call is missing a thought_signature in functionCall parts."}}';

describe("reading a provider's refusal", () => {
	it("tells too-many-requests, overloaded and rejected apart", () => {
		expect(classifyFailure(QUOTA)).toBe("rate_limit");
		expect(classifyFailure(BUSY)).toBe("overloaded");
		expect(classifyFailure(SIGNATURE)).toBe("rejected");
		expect(classifyFailure("socket hang up")).toBe("other");
		expect(classifyFailure(undefined)).toBe("other");
	});
});

describe("policy rule provider-trouble-fallback", () => {
	const strong = { model: "strong", effort: "medium" } as const;
	const run = (over: Parameters<typeof signals>[0], reason: "retry" | "continuation" = "retry") =>
		decide({
			policy,
			prices,
			signals: signals(over),
			current: strong,
			advice: advice("strong"),
			reason,
		}).decision;

	it("a first refusal keeps the model (retry-stays)", () => {
		const d = run({
			providerFailure: { model: "strong", kind: "rate_limit", consecutive: 1 },
		});
		expect(d.action).toBe("stay");
		expect(d.rule).toBe("retry-stays");
	});

	it("repeated refusals send the retry to a model on another provider", () => {
		const d = run({
			providerFailure: { model: "strong", kind: "rate_limit", consecutive: 2 },
		});
		expect(d.action).toBe("switch_model");
		expect(d.choice.model).toBe("backup"); // groq, not the other google model: the same provider is probably in trouble too
		expect(d.rule).toBe("provider-trouble-fallback");
		expect(d.explanation).toMatch(/refused 2 times in a row \(too many requests\)/);
	});

	it("never falls below a floor: a payments task keeps retrying the strong model", () => {
		const d = run({
			providerFailure: { model: "strong", kind: "overloaded", consecutive: 5 },
			sensitiveHits: ["payments/"],
		});
		expect(d.action).toBe("stay");
		expect(d.choice.model).toBe("strong");
		expect(d.explanation).toMatch(/no other allowed model meets tier 2/);
	});

	it("does not move for a request the provider rejected outright (sending it elsewhere is not a retry)", () => {
		expect(
			run({
				providerFailure: { model: "strong", kind: "rejected", consecutive: 3 },
			}).action,
		).toBe("stay");
	});

	it("respects the switch limit", () => {
		const d = run({
			providerFailure: { model: "strong", kind: "rate_limit", consecutive: 2 },
			switchesSoFar: policy.noSwitch.maxSwitchesPerTask,
		});
		expect(d.action).toBe("stay");
		expect(d.rule).toBe("switch-limit");
	});
});

describe("router: a refused call", () => {
	it("is traced with its error, does not move the prefix or the cost, and feeds the next decision", async () => {
		const lines: TraceRecord[] = [];
		let now = 1_000_000;
		const router = new Router({
			policy,
			prices,
			engine: new HeuristicEngine(),
			sink: (r) => lines.push(r),
			sessionId: "s",
			taskId: "t",
			now: () => now,
		});
		router.current = { model: "strong", effort: "medium" };
		await router.decideCall("continuation", "task");
		now += 2000;
		router.recordUsage({
			provider: "google",
			model: "gemini-4-hydrogen",
			effort: "medium",
			input: 9000,
			cacheRead: 0,
			cacheWrite: 0,
			output: 200,
			reportedCostUsd: 0,
		});
		const costAfterGoodCall = router.state.snapshot(now).taskCostUsd;

		for (const reason of ["continuation", "retry"] as const) {
			await router.decideCall(reason, "task");
			router.recordFailure(QUOTA);
		}
		const s = router.state.snapshot(now);
		expect(s.providerFailure).toEqual({
			model: "strong",
			kind: "rate_limit",
			consecutive: 2,
		});
		expect(s.prefixTokens).toBe(9200);
		expect(s.callIndex).toBe(1);
		expect(s.taskCostUsd).toBe(costAfterGoodCall);
		expect(lines[2].actual).toBeNull();
		expect(lines[2].error?.kind).toBe("rate_limit");

		const d = await router.decideCall("retry", "task");
		expect(d.rule).toBe("provider-trouble-fallback");
		expect(d.choice.model).toBe("backup");
		router.noteContextRepair("x", 0);
		router.recordUsage({
			provider: "groq",
			model: "openai/gpt-oss-120b",
			effort: "medium",
			input: 9300,
			cacheRead: 0,
			cacheWrite: 0,
			output: 100,
			reportedCostUsd: 0,
		});
		expect(router.state.snapshot(now).providerFailure).toBeNull();
	});
});
