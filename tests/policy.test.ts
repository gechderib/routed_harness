import { describe, expect, it } from "vitest";
import { decide } from "../src/policy/decide.ts";
import { advice, policy, prices, signals } from "./helpers.ts";

const cheap = { model: "cheap", effort: "medium" as const };
const strong = { model: "strong", effort: "medium" as const };
const run = (over: Partial<Parameters<typeof decide>[0]>) =>
	decide({
		policy,
		prices,
		signals: signals(),
		current: cheap,
		advice: advice("cheap"),
		reason: "continuation",
		...over,
	});

describe("policy", () => {
	it("starts on the start model", () => {
		const { decision } = run({
			current: null,
			signals: signals({
				callIndex: 0,
				secondsSinceLastCall: null,
				prefixTokens: 0,
			}),
		});
		expect(decision.action).toBe("start");
		expect(decision.choice).toEqual(cheap);
	});

	it("FLOOR: an engine that confidently asks for the cheap model cannot go below a sensitive-path floor", () => {
		const { decision } = run({
			current: strong,
			advice: advice("cheap", 1.0),
			signals: signals({
				sensitiveHits: ["auth/"],
				cleanTurns: 10,
				secondsSinceLastCall: 9999,
			}),
		});
		expect(decision.choice.model).toBe("strong");
		expect(decision.rule).toBe("sensitive-floor");
		expect(decision.rulesFired.at(-1)).toBe("sensitive-floor");
	});

	it("FLOOR: applies at the very first call and overrides the start model", () => {
		const { decision } = run({
			current: null,
			signals: signals({ sensitiveHits: ["payments/"] }),
		});
		expect(decision.choice.model).toBe("strong");
		expect(decision.rule).toBe("sensitive-floor");
	});

	it("FLOOR: beats the cost ceiling and the switch limit", () => {
		const { decision } = run({
			signals: signals({
				sensitiveHits: ["auth/"],
				taskCostUsd: 99,
				switchesSoFar: 99,
			}),
		});
		expect(decision.choice.model).toBe("strong");
	});

	it("steps up when two run signals fire, even though the switch is dearer", () => {
		const { decision, estimate } = run({
			signals: signals({ failedTestRuns: 2, maxEditsSameFile: 3 }),
		});
		expect(decision.action).toBe("switch_model");
		expect(decision.choice.model).toBe("strong");
		expect(decision.rule).toBe("step-up-on-signals");
		expect(estimate.switchUsd).toBeGreaterThan(estimate.stayUsd as number);
		expect(decision.loses.join(" ")).toMatch(/thinking blocks/);
	});

	it("does not step up on a single signal", () => {
		expect(run({ signals: signals({ failedTestRuns: 5 }) }).decision.action).toBe("stay");
	});

	it("on the top tier, signals raise effort instead", () => {
		const { decision } = run({
			current: strong,
			advice: advice("strong"),
			signals: signals({ failedCommands: 2, turnsWithoutProgress: 4 }),
		});
		expect(decision.action).toBe("change_effort");
		expect(decision.choice).toEqual({ model: "strong", effort: "high" });
	});

	it("latency target blocks an effort raise", () => {
		const { decision } = run({
			current: strong,
			advice: advice("strong"),
			signals: signals({
				failedCommands: 2,
				turnsWithoutProgress: 4,
				medianLatencyMs: 90_000,
			}),
		});
		expect(decision.action).toBe("stay");
		expect(decision.rule).toBe("latency-target");
	});

	it("cost ceiling blocks a step-up", () => {
		const { decision } = run({
			signals: signals({
				failedTestRuns: 2,
				maxEditsSameFile: 3,
				taskCostUsd: 2,
			}),
		});
		expect(decision.action).toBe("stay");
		expect(decision.rule).toBe("cost-ceiling");
	});

	it("refuses a step-down on a warm cache that does not pay back", () => {
		// With these prices a step down pays back within ~3 calls, so ask for payback within 1 call.
		const strict = { ...policy, stepDown: { ...policy.stepDown, paybackWithinCalls: 1 } };
		const { decision, estimate } = run({
			policy: strict,
			current: strong,
			advice: advice("cheap", 0.9),
			signals: signals({ cleanTurns: 5, prefixTokens: 60_000 }),
		});
		expect(decision.action).toBe("stay");
		expect(decision.rule).toBe("step-down-must-pay-back");
		expect(estimate.candidate.model).toBe("cheap"); // the refused switch is still priced and logged
	});

	it("allows the same step-down when the cache is cold", () => {
		const { decision } = run({
			current: strong,
			advice: advice("cheap", 0.9),
			signals: signals({ cleanTurns: 5, secondsSinceLastCall: 99_999 }),
		});
		expect(decision.action).toBe("switch_model");
		expect(decision.choice.model).toBe("cheap");
	});

	it("refuses a step-down without enough clean turns or confidence", () => {
		const cold = { secondsSinceLastCall: 99_999 };
		expect(
			run({
				current: strong,
				advice: advice("cheap", 0.9),
				signals: signals({ cleanTurns: 1, ...cold }),
			}).decision.rule,
		).toBe("step-down-needs-clean-run");
		expect(
			run({
				current: strong,
				advice: advice("cheap", 0.7),
				signals: signals({ cleanTurns: 9, ...cold }),
			}).decision.rule,
		).toBe("step-down-needs-clean-run");
	});

	it("ignores low-confidence advice", () => {
		const { decision } = run({ advice: advice("strong", 0.3) });
		expect(decision.action).toBe("stay");
		expect(decision.rule).toBe("ignore-low-confidence");
	});

	it("discards advice naming a model outside the allowed list", () => {
		const { decision } = run({ advice: advice("gpt-secret", 1) });
		expect(decision.choice).toEqual(cheap);
		expect(decision.rulesFired).toContain("allowed-models");
	});

	it("switch limit and spacing hold", () => {
		const trouble = { failedTestRuns: 2, maxEditsSameFile: 3 };
		expect(run({ signals: signals({ ...trouble, switchesSoFar: 4 }) }).decision.rule).toBe("switch-limit");
		expect(
			run({
				signals: signals({
					...trouble,
					switchesSoFar: 1,
					callsSinceLastSwitch: 1,
				}),
			}).decision.rule,
		).toBe("switch-spacing");
	});

	it("a retry stays on the same model", () => {
		const { decision } = run({
			reason: "retry",
			advice: advice("strong", 1),
			signals: signals({ failedTestRuns: 9, maxEditsSameFile: 9 }),
		});
		expect(decision.action).toBe("stay");
		expect(decision.rule).toBe("retry-stays");
	});
});
