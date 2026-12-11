import { describe, expect, it } from "vitest";
import { HeuristicEngine } from "../src/engines/heuristic.ts";
import { decide } from "../src/policy/decide.ts";
import { Router } from "../src/router.ts";
import type { TraceRecord } from "../src/types.ts";
import { advice, policy, prices, signals } from "./helpers.ts";

const cheap = { model: "cheap", effort: "medium" as const };
const struggling = { failedTestRuns: 2, failedCommands: 2 };
const run = (over: Partial<Parameters<typeof decide>[0]>) =>
	decide({ policy, prices, signals: signals(), current: cheap, advice: advice("cheap"), reason: "continuation", ...over });

describe("policy rule switch-waits-for-turn", () => {
	it("both Gemini models only accept a switch at the start of a turn; the backup accepts one any time", () => {
		expect(policy.pool.filter((m) => m.needsNewTurnToSwitchIn).map((m) => m.key)).toEqual(["cheap", "strong"]);
	});

	it("holds a step up while the turn is not open, and still prices the switch it held", () => {
		const { decision, estimate } = run({ signals: signals(struggling), turnOpen: false });
		expect(decision.action).toBe("stay");
		expect(decision.rule).toBe("switch-waits-for-turn");
		expect(decision.rulesFired).toContain("step-up-on-signals");
		expect(estimate.candidate.model).toBe("strong");
	});

	it("makes the same step up on a call that opens a turn", () => {
		const { decision } = run({ signals: signals(struggling), turnOpen: true });
		expect(decision.action).toBe("switch_model");
		expect(decision.choice.model).toBe("strong");
		expect(decision.rule).toBe("step-up-on-signals");
	});

	it("does not hold a fallback onto the backup, which accepts another model's tool calls", () => {
		const { decision } = run({
			reason: "retry",
			turnOpen: false,
			signals: signals({ providerFailure: { model: "cheap", kind: "overloaded", consecutive: 2 } }),
		});
		expect(decision.rule).toBe("provider-trouble-fallback");
		expect(decision.choice.model).toBe("backup");
	});

	it("never holds the floor: the floor is still applied last", () => {
		const { decision } = run({ signals: signals({ sensitiveHits: ["payments/"] }), turnOpen: false });
		expect(decision.rule).toBe("sensitive-floor");
		expect(decision.choice.model).toBe("strong");
	});
});

describe("router: opening a turn before a switch", () => {
	const setup = () => {
		const lines: TraceRecord[] = [];
		const router = new Router({ policy, prices, engine: new HeuristicEngine(), sink: (r) => lines.push(r), sessionId: "s", taskId: "t", now: () => 1_000_000 });
		return { router, lines };
	};
	const usage = { provider: "google", model: "gemini-3.1-flash-lite", effort: "medium" as const, input: 5000, cacheRead: 0, cacheWrite: 0, output: 50, reportedCostUsd: 0 };

	it("asks for a new turn only when the next decision would switch onto a model that needs one", async () => {
		const { router } = setup();
		await router.decideCall("user", "task");
		router.recordUsage(usage);
		expect(await router.wantsNewTurn("task")).toBe(false); // nothing is wrong yet
		router.event({ type: "read", path: "payments/ledger.py" });
		expect(await router.wantsNewTurn("task")).toBe(true); // the floor now requires the strong model
		router.handoffNoteQueued = true;
		expect(await router.wantsNewTurn("task")).toBe(false); // the note is already on its way
	});

	it("switches on the call that sees the opened turn and flags the note in the trace", async () => {
		const { router, lines } = setup();
		await router.decideCall("user", "task");
		router.recordUsage(usage);
		router.event({ type: "read", path: "payments/ledger.py" });
		router.handoffNoteQueued = true; // what the adapter does after sending the note
		const d = await router.decideCall("user", "task", 0, true);
		router.recordUsage({ ...usage, model: "gemini-4-hydrogen" });
		expect(d.action).toBe("switch_model");
		expect(d.choice.model).toBe("strong");
		expect(lines[1]).toMatchObject({ turnOpen: true, handoffNote: true });
		expect(router.handoffNoteQueued).toBe(false);
		expect(await router.wantsNewTurn("task")).toBe(false); // already on the strong model
	});
});
