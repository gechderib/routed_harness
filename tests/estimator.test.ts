import { describe, expect, it } from "vitest";
import { cacheStatus, costOfUsage, estimatePinnedCost, estimateSwitch } from "../src/cost/estimator.ts";
import type { ModelPrice } from "../src/types.ts";
import { signals } from "./helpers.ts";

// The brief's worked example: cache read 0.05x, cache write 1.25x, candidate at one fifth the price.
const frontier: ModelPrice = { input: 10, output: 50, cacheRead: 0.5, cacheWrite: 12.5, cacheLifetimeSec: 300, minCacheableTokens: 1024, effortChangeKeepsCache: false };
const fifth: ModelPrice = { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5, cacheLifetimeSec: 300, minCacheableTokens: 1024, effortChangeKeepsCache: false };
const table = { frontier, fifth };
const on = (model: string) => ({ model, effort: "medium" as const });

describe("estimateSwitch", () => {
	it("reproduces the brief's 60,000-token example: switching down is 5x dearer for the next call", () => {
		const s = signals({ prefixTokens: 60_000, avgOutputTokens: 1 });
		const e = estimateSwitch(s, on("frontier"), on("fifth"), table);
		expect(e.cacheWarm).toBe(true);
		// 60,000 x 0.05 = 3,000 token-equivalents at the frontier input price ($10/M) = $0.03
		expect(e.stayUsd).toBeCloseTo(0.03, 3);
		// 60,000 x 1.25 / 5 = 15,000 token-equivalents = $0.15
		expect(e.switchUsd).toBeCloseTo(0.15, 3);
		// each later call saves 60,000 x (0.5 - 0.1)/1M = $0.024 -> (0.15-0.03)/0.024 = 5 calls
		expect(e.paybackCalls).toBe(5);
	});

	it("a cold cache makes stepping down free", () => {
		const s = signals({ prefixTokens: 60_000, secondsSinceLastCall: 301 });
		const e = estimateSwitch(s, on("frontier"), on("fifth"), table);
		expect(e.cacheWarm).toBe(false);
		expect(e.switchUsd).toBeLessThan(e.stayUsd as number);
		expect(e.paybackCalls).toBe(0);
	});

	it("treats a compaction as a cache reset", () => {
		const s = signals({ compactedSinceLastCall: true });
		expect(cacheStatus(s, frontier).warm).toBe(false);
		expect(cacheStatus(s, frontier).why).toMatch(/compact/);
	});

	it("is cold below the provider's caching minimum and on the first call", () => {
		expect(cacheStatus(signals({ prefixTokens: 500 }), frontier).warm).toBe(false);
		expect(cacheStatus(signals({ secondsSinceLastCall: null }), frontier).warm).toBe(false);
	});

	it("prices an effort change as a cache rebuild when the provider ties cache to effort", () => {
		const s = signals({ prefixTokens: 60_000, avgOutputTokens: 1 });
		const e = estimateSwitch(s, on("frontier"), { model: "frontier", effort: "high" }, table);
		expect(e.switchUsd).toBeCloseTo(0.75, 3); // 60,000 x $12.5/M
		const keeps = { frontier: { ...frontier, effortChangeKeepsCache: true } };
		expect(estimateSwitch(s, on("frontier"), { model: "frontier", effort: "high" }, keeps).switchUsd).toBeCloseTo(0.03, 3);
	});

	it("stepping up never pays back on price", () => {
		const e = estimateSwitch(signals(), on("fifth"), on("frontier"), table);
		expect(e.paybackCalls).toBeNull();
	});
});

describe("costing reported usage", () => {
	it("splits cached input, uncached input and output", () => {
		const c = costOfUsage({ uncachedInput: 1000, cacheRead: 10_000, cacheWrite: 2000, output: 500 }, frontier);
		expect(c.cachedInput).toBeCloseTo(0.005, 6);
		expect(c.uncachedInput).toBeCloseTo(0.01 + 0.025, 6);
		expect(c.output).toBeCloseTo(0.025, 6);
		expect(c.total).toBeCloseTo(0.065, 6);
	});

	it("pinned estimate: first call writes, later calls read the previous prefix", () => {
		const usd = estimatePinnedCost(
			[
				{ inputTotal: 10_000, output: 100 },
				{ inputTotal: 12_000, output: 100 },
			],
			frontier,
		);
		const expected = (10_000 * 12.5 + 100 * 50 + 10_000 * 0.5 + 2000 * 12.5 + 100 * 50) / 1e6;
		expect(usd).toBeCloseTo(expected, 6);
	});
});
