import { readFileSync } from "node:fs";
import { parsePolicy, parsePricing } from "../src/policy/schema.ts";
import type { Advice, Signals } from "../src/types.ts";

export const policy = parsePolicy(readFileSync(new URL("../policy.yaml", import.meta.url), "utf8"));
export const prices = parsePricing(readFileSync(new URL("../pricing.yaml", import.meta.url), "utf8"), policy);

export const signals = (over: Partial<Signals> = {}): Signals => ({
	callIndex: 5,
	prefixTokens: 30_000,
	avgOutputTokens: 500,
	secondsSinceLastCall: 10,
	compactedSinceLastCall: false,
	failedCommands: 0,
	failedTestRuns: 0,
	maxEditsSameFile: 0,
	turnsWithoutProgress: 0,
	cleanTurns: 0,
	sensitiveHits: [],
	taskCostUsd: 0,
	medianLatencyMs: 5000,
	switchesSoFar: 0,
	callsSinceLastSwitch: 5,
	callsOnCurrentModel: 5,
	lastCachedInputTokens: 25_000,
	providerFailure: null,
	lastRefusal: null,
	...over,
});

export const advice = (model: string, confidence = 0.9, effort: Advice["effort"] = "medium"): Advice => ({
	engine: "test",
	model,
	effort,
	confidence,
	reason: "test",
});
