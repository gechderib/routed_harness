import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { liveNotice } from "../src/observe/notice.ts";
import { decide } from "../src/policy/decide.ts";
import { parsePolicy } from "../src/policy/schema.ts";
import { advice, policy, prices, signals } from "./helpers.ts";

const cheap = { model: "cheap", effort: "medium" as const };
const backup = { model: "backup", effort: "medium" as const };
const run = (over: Partial<Parameters<typeof decide>[0]>) =>
	decide({ policy, prices, signals: signals(), current: cheap, advice: advice("cheap"), reason: "continuation", ...over });
const lookup = (k: string) => policy.pool.find((m) => m.key === k) as (typeof policy.pool)[number];

describe("backup model", () => {
	it("is in the pool but not among the models engines and step rules choose from", () => {
		expect(policy.pool.map((m) => m.key)).toContain("backup");
		expect(policy.routable.map((m) => m.key)).toEqual(["cheap", "strong"]);
	});

	it("is ignored when an engine suggests it (allowed-models)", () => {
		const { decision } = run({ advice: advice("backup", 0.95) });
		expect(decision.rule).toBe("allowed-models");
		expect(decision.choice.model).toBe("cheap");
	});

	it("covers for the cheap model when Google keeps refusing, preferring another provider", () => {
		const { decision } = run({
			reason: "retry",
			signals: signals({ providerFailure: { model: "cheap", kind: "overloaded", consecutive: 2 } }),
		});
		expect(decision.rule).toBe("provider-trouble-fallback");
		expect(decision.choice.model).toBe("backup");
	});

	it("goes back to the start model after the spacing window", () => {
		const { decision } = run({ current: backup, signals: signals({ callsOnCurrentModel: 3, switchesSoFar: 1, callsSinceLastSwitch: 3 }) });
		expect(decision.rule).toBe("backup-return");
		expect(decision.choice.model).toBe("cheap");
	});

	it("does not claim a return it cannot make while the spacing rule still blocks a switch", () => {
		const { decision } = run({ current: backup, signals: signals({ callsOnCurrentModel: 4, switchesSoFar: 1, callsSinceLastSwitch: 2 }) });
		expect(decision.rule).not.toBe("backup-return");
		expect(decision.action).toBe("stay");
	});

	it("waits to go back while the start model has refused a call recently", () => {
		const recent = signals({ callsOnCurrentModel: 5, switchesSoFar: 1, callsSinceLastSwitch: 5, lastRefusal: { model: "cheap", secondsAgo: 60 } });
		expect(run({ current: backup, signals: recent }).decision.rule).not.toBe("backup-return");
		const old = signals({ callsOnCurrentModel: 5, switchesSoFar: 1, callsSinceLastSwitch: 5, lastRefusal: { model: "cheap", secondsAgo: 400 } });
		expect(run({ current: backup, signals: old }).decision.rule).toBe("backup-return");
	});

	it("stays on the backup before the spacing window is over", () => {
		const { decision } = run({ current: backup, signals: signals({ callsOnCurrentModel: 1, switchesSoFar: 1, callsSinceLastSwitch: 1 }) });
		expect(decision.action).toBe("stay");
	});

	it("never covers sensitive work: the floor lifts it to the strong model", () => {
		const { decision } = run({ current: backup, signals: signals({ sensitiveHits: ["payments/"], callsOnCurrentModel: 1, switchesSoFar: 1, callsSinceLastSwitch: 1 }) });
		expect(decision.rule).toBe("sensitive-floor");
		expect(decision.choice.model).toBe("strong");
	});

	it("cannot be the pinned or start model", () => {
		const text = readFileSync(new URL("../policy.yaml", import.meta.url), "utf8");
		expect(() => parsePolicy(text.replace("start_model: cheap", "start_model: backup"))).toThrow(/backup_only/);
	});
});

describe("live notice", () => {
	it("says one short line when the model changes, and nothing for a plain stay", () => {
		const sw = run({ signals: signals({ failedTestRuns: 2, failedCommands: 2 }) }).decision;
		const text = liveNotice(sw, cheap, lookup) as string;
		expect(text).toBe("router: model changed gemini-3.1-flash-lite → gemini-4-hydrogen (medium) · rule step-up-on-signals · /route explains");
		const stay = run({}).decision;
		expect(liveNotice(stay, cheap, lookup)).toBeNull();
	});

	it("announces the first call", () => {
		const { decision } = run({ current: null, signals: signals({ callIndex: 0, prefixTokens: 0, secondsSinceLastCall: null }) });
		expect(liveNotice(decision, null, lookup)).toMatch(/^router: started on gemini-3.1-flash-lite/);
	});
});
