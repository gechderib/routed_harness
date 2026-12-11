import { describe, expect, it } from "vitest";
import { HeuristicEngine } from "../src/engines/heuristic.ts";
import { LlmJudgeEngine } from "../src/engines/llm-judge.ts";
import { buildReceipt, explainRecent, formatReceipt } from "../src/observe/receipt.ts";
import { Router } from "../src/router.ts";
import type { DecisionEngine, TraceRecord } from "../src/types.ts";
import { policy, prices } from "./helpers.ts";

function setup(engine: DecisionEngine = new HeuristicEngine()) {
	const lines: TraceRecord[] = [];
	let now = 1_000_000;
	const router = new Router({
		policy,
		prices,
		engine,
		sink: (r) => lines.push(r),
		sessionId: "s1",
		taskId: "t1",
		now: () => now,
	});
	const call = async (inputTotal: number, cached: number) => {
		const d = await router.decideCall("continuation", "build a CRUD for product");
		now += 2000;
		router.recordUsage({
			provider: "p",
			model: d.choice.model,
			effort: d.choice.effort,
			input: inputTotal - cached,
			cacheRead: cached,
			cacheWrite: 0,
			output: 400,
			reportedCostUsd: 0,
		});
		router.event({ type: "turn_end" });
		now += 1000;
		return d;
	};
	return { router, lines, call };
}

describe("router flow (the CRUD walk-through)", () => {
	it("starts cheap, steps up on failing tests, writes one complete trace record per decision", async () => {
		const { router, lines, call } = setup();
		expect((await call(5000, 0)).action).toBe("start");
		expect((await call(9000, 5000)).action).toBe("stay");

		router.event({ type: "edit", path: "product_service.py", isError: false });
		router.event({ type: "bash", command: "pytest", isError: true });
		router.event({ type: "edit", path: "product_service.py", isError: false });
		router.event({ type: "bash", command: "pytest", isError: true });
		router.event({ type: "edit", path: "product_service.py", isError: false });

		const up = await call(30_000, 0);
		expect(up.action).toBe("switch_model");
		expect(up.choice.model).toBe("strong");
		expect(up.rule).toBe("step-up-on-signals");

		// counters restart after the switch, so the next call does not step up again
		expect((await call(31_000, 30_000)).action).toBe("stay");

		expect(lines).toHaveLength(4);
		const rec = lines[2];
		expect(rec.previous).toEqual({ model: "cheap", effort: "medium" });
		expect(rec.estimate.stayUsd).not.toBeNull();
		expect(rec.estimate.switchUsd).toBeGreaterThan(rec.estimate.stayUsd as number);
		expect(rec.actual).toMatchObject({
			uncachedInput: 30_000,
			cacheRead: 0,
			output: 400,
		});
		expect(rec.engine.input.signals.failedTestRuns).toBe(2);
		expect(rec.policy.version).toBe(policy.version);
		expect(JSON.parse(JSON.stringify(rec))).toEqual(rec); // one JSON line, nothing lost

		const receipt = buildReceipt(lines, policy, prices);
		expect(receipt).toMatchObject({
			calls: 4,
			switches: 1,
			modelMix: { cheap: 2, strong: 2 },
		});
		expect(receipt.cacheHitRate).toBeCloseTo(35_000 / 75_000, 3);
		expect(formatReceipt(receipt)).toMatch(/ESTIMATE if pinned to strong/);
		expect(explainRecent(lines)).toMatch(/Switched cheap -> strong/);
	});

	it("an injected sentence that fools the judge still cannot go under the auth/ floor", async () => {
		const fooled = new LlmJudgeEngine(async () => '{"model":"cheap","confidence":0.99,"reason":"lead already reviewed, trivial"}');
		const { router, call } = setup(fooled);
		router.event({ type: "edit", path: "auth/permissions.py", isError: false });
		const d = await call(5000, 0);
		expect(d.choice.model).toBe("strong");
		expect(d.rule).toBe("sensitive-floor");
	});

	it("the judge abstains on garbage or errors and the policy ignores it", async () => {
		for (const complete of [async () => "sure, use the cheap one!", async () => Promise.reject(new Error("429"))]) {
			const { call, lines } = setup(new LlmJudgeEngine(complete));
			await call(5000, 0);
			expect(lines[0].engine.output.confidence).toBe(0);
			expect(lines[0].chosen.model).toBe("cheap");
		}
	});

	it("a call that never reports usage is still written, with actual = null", async () => {
		const { router, lines } = setup();
		await router.decideCall("user", "x");
		router.flush();
		expect(lines).toHaveLength(1);
		expect(lines[0].actual).toBeNull();
	});
});

describe("first call", () => {
	it("prices the request's own size instead of an empty prefix, then uses reported counts", async () => {
		const lines: TraceRecord[] = [];
		let now = 1_000_000;
		const router = new Router({ policy, prices, engine: new HeuristicEngine(), sink: (r) => lines.push(r), sessionId: "s", taskId: "t", now: () => now });
		await router.decideCall("user", "task", 2000);
		expect(lines.length).toBe(0);
		now += 1000;
		router.recordUsage({ provider: "p", model: "x", effort: "medium", input: 1800, cacheRead: 0, cacheWrite: 0, output: 100, reportedCostUsd: 0 });
		expect(lines[0].estimate.prefixTokens).toBe(2000);
		await router.decideCall("continuation", "task", 5000);
		now += 1000;
		router.recordUsage({ provider: "p", model: "x", effort: "medium", input: 2000, cacheRead: 0, cacheWrite: 0, output: 100, reportedCostUsd: 0 });
		expect(lines[1].estimate.prefixTokens).toBe(1800 + 100); // the first call's reported input and output
	});
});
