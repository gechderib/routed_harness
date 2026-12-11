import { describe, expect, it } from "vitest";
import { cacheStatus, costOfUsage, estimatePinnedCost, estimateSwitch } from "../src/cost/estimator.ts";
import type { ModelPrice } from "../src/types.ts";
import { prices, signals } from "./helpers.ts";

// The brief's worked example: cache read 0.05x, cache write 1.25x, candidate at one fifth the price.
const frontier: ModelPrice = {
	input: 10,
	output: 50,
	cacheRead: 0.5,
	cacheWrite: 12.5,
	cacheLifetimeSec: 300,
	minCacheableTokens: 1024,
	effortChangeKeepsCache: false,
};
const fifth: ModelPrice = {
	input: 2,
	output: 10,
	cacheRead: 0.1,
	cacheWrite: 2.5,
	cacheLifetimeSec: 300,
	minCacheableTokens: 1024,
	effortChangeKeepsCache: false,
};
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
		expect(cacheStatus(signals({ prefixTokens: 500, lastCachedInputTokens: null }), frontier).warm).toBe(false);
		expect(cacheStatus(signals({ secondsSinceLastCall: null }), frontier).warm).toBe(false);
	});

	it("is warm below the documented minimum once the provider has reported a cache hit", () => {
		// Seen on 11 December: Gemini reported 533 cached tokens on a 2,674-token input, under the 4,096 I had documented.
		const s = cacheStatus(signals({ prefixTokens: 500, lastCachedInputTokens: 200, lastInputTokens: 450 }), frontier);
		expect(s.warm).toBe(true);
	});

	it("prices only the observed cached share of a warm prefix at the cache-read price", () => {
		// Last call: 10,000 input tokens of which 6,000 were read from cache. Next prefix: 10,000.
		const s = signals({ prefixTokens: 10_000, appendedTokens: 0, avgOutputTokens: 1, lastCachedInputTokens: 6_000, lastInputTokens: 10_000 });
		const e = estimateSwitch(s, on("frontier"), on("frontier"), table);
		expect(e.cacheWarm).toBe(true);
		expect(e.cachedShare).toBe(0.6);
		expect(e.stayUsd as number).toBeCloseTo((6_000 * 0.5 + 4_000 * 10 + 1 * 50) / 1e6, 6);
		// With no observation yet, the whole prefix is assumed cached (the documented behaviour).
		const assumed = estimateSwitch(signals({ prefixTokens: 10_000, appendedTokens: 0, avgOutputTokens: 1, lastCachedInputTokens: null }), on("frontier"), on("frontier"), table);
		expect(assumed.stayUsd as number).toBeCloseTo((10_000 * 0.5 + 1 * 50) / 1e6, 6);
	});

	it("expects the median output, so one long answer does not move the estimate", () => {
		const e = estimateSwitch(signals({ avgOutputTokens: 500, medianOutputTokens: 40 }), on("frontier"), on("frontier"), table);
		expect(e.expectedOutputTokens).toBe(40);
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

	it("pinned estimate: a prefix under the provider's minimum gets no cache discount", () => {
		const usd = estimatePinnedCost(
			[
				{ inputTotal: 900, output: 100 },
				{ inputTotal: 1000, output: 100 },
			],
			frontier, // minimum 1024 tokens
		);
		const expected = (900 * 10 + 100 * 50 + 1000 * 10 + 100 * 50) / 1e6; // plain input price: nothing is cached, so no write premium either
		expect(usd).toBeCloseTo(expected, 6);
	});
});

describe("observed cache beats assumed cache", () => {
	const cur = { model: "cheap", effort: "medium" } as const;
	const up = { model: "strong", effort: "medium" } as const;

	it("is cold when the provider reported no cached tokens on a second call in a row", () => {
		const est = estimateSwitch(signals({ callsOnCurrentModel: 2, lastCachedInputTokens: 0 }), cur, up, prices);
		expect(est.cacheWarm).toBe(false);
		expect(est.cacheState).toMatch(/reported no cached tokens/);
	});

	it("does not conclude anything from the first call on a model, which never reads a cache", () => {
		expect(estimateSwitch(signals({ callsOnCurrentModel: 1, lastCachedInputTokens: 0 }), cur, up, prices).cacheWarm).toBe(true);
	});
});

describe("tool output added since the last call", () => {
	const cur = { model: "strong", effort: "medium" } as const;

	it("is billed at the full input price on a warm cache, not at the cache-read price", () => {
		const base = estimateSwitch(signals({ appendedTokens: 0 }), cur, cur, prices);
		const withTool = estimateSwitch(signals({ appendedTokens: 10_000 }), cur, cur, prices);
		expect(base.cacheWarm).toBe(true);
		// 10,000 tokens at the full input price (not the cache-read price) more.
		expect(withTool.stayUsd as number).toBeCloseTo((base.stayUsd as number) + (10_000 * prices.strong.input) / 1e6, 6);
		expect(withTool.appendedTokens).toBe(10_000);
	});

	it("makes a switch dearer too, because the candidate has none of it cached", () => {
		const up = { model: "cheap", effort: "medium" } as const;
		const a = estimateSwitch(signals({ appendedTokens: 0 }), cur, up, prices);
		const b = estimateSwitch(signals({ appendedTokens: 10_000 }), cur, up, prices);
		expect(b.switchUsd).toBeGreaterThan(a.switchUsd);
	});
});
