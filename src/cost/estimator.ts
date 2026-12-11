/**
 * The switch-cost model. Prices the NEXT call two ways (stay, switch) before any switch happens.
 *
 *   warm stay   = prefix x cacheRead(current) + appended x input(current) + output x output(current)
 *   cold stay   = (prefix + appended) x cacheWrite(current) + output x output(current)
 *   switch      = (prefix + appended) x cacheWrite(candidate) + output x output(candidate)
 *
 * `prefix` is what the previous call sent plus what it answered; `appended` is what Pi has added
 * since (tool results, estimated at 4 characters per token). Only the prefix can be a cache hit.
 *
 * The cache is warm only if the previous call was on the same model (and effort, where the provider
 * ties the cache to effort), finished less than the provider's cache lifetime ago, the prefix is
 * large enough to be cached at all, and Pi has not compacted since.
 *
 * Known error: `appended` is a character-count estimate, not the provider's tokenizer.
 */
import type { ModelChoice, ModelPrice, Signals, SwitchEstimate } from "../types.ts";

export type PriceTable = Record<string, ModelPrice>;

/** Used to price output before the session has produced any. */
export const DEFAULT_OUTPUT_TOKENS = 600;

const usd = (tokens: number, perMillion: number) => (tokens * perMillion) / 1_000_000;
const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

export function cacheStatus(signals: Signals, price: ModelPrice): { warm: boolean; why: string } {
	if (signals.secondsSinceLastCall == null) return { warm: false, why: "cold: first call of the session" };
	if (price.cacheLifetimeSec <= 0) return { warm: false, why: "cold: this provider does not cache" };
	// What the provider reported beats what its documentation promises. The first call on a model
	// always reads nothing, so only a second call in a row with no cached tokens counts as evidence.
	if (signals.callsOnCurrentModel >= 2 && signals.lastCachedInputTokens === 0) return { warm: false, why: "cold: the provider reported no cached tokens on the last call" };
	if (signals.compactedSinceLastCall)
		return {
			warm: false,
			why: "cold: Pi compacted the conversation, the old prefix is gone",
		};
	if (signals.prefixTokens < price.minCacheableTokens)
		return {
			warm: false,
			why: `cold: prefix ${signals.prefixTokens} tokens is under the ${price.minCacheableTokens}-token caching minimum`,
		};
	const age = Math.round(signals.secondsSinceLastCall);
	if (age >= price.cacheLifetimeSec)
		return {
			warm: false,
			why: `cold: ${age}s idle, cache lifetime is ${price.cacheLifetimeSec}s`,
		};
	return {
		warm: true,
		why: `warm: ${age}s since last call, cache lifetime is ${price.cacheLifetimeSec}s`,
	};
}

/** Price of writing a prefix into a model that has no cache of it. */
function coldPrefixRate(prefix: number, p: ModelPrice): number {
	const cacheable = p.cacheLifetimeSec > 0 && prefix >= p.minCacheableTokens;
	return cacheable ? p.cacheWrite : p.input;
}

export function estimateSwitch(signals: Signals, current: ModelChoice | null, candidate: ModelChoice, prices: PriceTable): SwitchEstimate {
	const prefix = signals.prefixTokens;
	const fresh = signals.appendedTokens ?? 0;
	const all = prefix + fresh;
	const out = signals.avgOutputTokens || DEFAULT_OUTPUT_TOKENS;
	const cand = mustPrice(prices, candidate.model);

	let warm = false;
	let cacheState = "cold: no model has run yet";
	let stayUsd: number | null = null;
	let stayNextUsd: number | null = null;
	if (current) {
		const cur = mustPrice(prices, current.model);
		const status = cacheStatus(signals, cur);
		warm = status.warm;
		cacheState = status.why;
		stayUsd = (warm ? usd(prefix, cur.cacheRead) + usd(fresh, cur.input) : usd(all, coldPrefixRate(all, cur))) + usd(out, cur.output);
		stayNextUsd = usd(all, cur.cacheRead) + usd(out, cur.output);
	}

	let switchUsd: number;
	const sameModel = current?.model === candidate.model;
	if (current && sameModel && (current.effort === candidate.effort || cand.effortChangeKeepsCache)) {
		switchUsd = stayUsd as number; // nothing is invalidated
	} else {
		// A different model, or an effort change that the provider treats as a new prefix.
		switchUsd = usd(all, coldPrefixRate(all, cand)) + usd(out, cand.output);
	}

	let paybackCalls: number | null = null;
	if (stayUsd != null && stayNextUsd != null) {
		const extra = switchUsd - stayUsd;
		const savingPerLaterCall = stayNextUsd - (usd(all, cand.cacheRead) + usd(out, cand.output));
		if (extra <= 0) paybackCalls = 0;
		else if (savingPerLaterCall > 0) paybackCalls = Math.ceil(extra / savingPerLaterCall);
	}

	return {
		prefixTokens: prefix,
		appendedTokens: fresh,
		expectedOutputTokens: out,
		cacheWarm: warm,
		cacheState,
		stay: current,
		stayUsd: stayUsd == null ? null : round6(stayUsd),
		candidate,
		switchUsd: round6(switchUsd),
		paybackCalls,
	};
}

/** List-price cost of usage the provider reported. */
export function costOfUsage(
	u: {
		uncachedInput: number;
		cacheRead: number;
		cacheWrite: number;
		output: number;
	},
	p: ModelPrice,
) {
	const cachedInput = usd(u.cacheRead, p.cacheRead);
	const uncachedInput = usd(u.uncachedInput, p.input) + usd(u.cacheWrite, p.cacheWrite);
	const output = usd(u.output, p.output);
	return {
		cachedInput: round6(cachedInput),
		uncachedInput: round6(uncachedInput),
		output: round6(output),
		total: round6(cachedInput + uncachedInput + output),
	};
}

/**
 * ESTIMATE of what the same calls would have cost pinned to one model with an unbroken cache:
 * each call re-reads the previous call's whole input from cache (only when that input reaches the
 * provider's minimum cacheable size) and pays full input for the rest.
 * The first call writes its prefix. Output tokens are assumed unchanged, which a different model
 * would not reproduce exactly. This is a label-as-estimate figure, never a measured one.
 */
export function estimatePinnedCost(calls: { inputTotal: number; output: number }[], p: ModelPrice): number {
	let total = 0;
	let previousInput = 0;
	for (const c of calls) {
		// A prefix shorter than the provider's minimum is never cached, however warm.
		const cached = previousInput >= p.minCacheableTokens ? Math.min(previousInput, c.inputTotal) : 0;
		const fresh = c.inputTotal - cached;
		total += usd(cached, p.cacheRead) + usd(fresh, coldPrefixRate(c.inputTotal, p)) + usd(c.output, p.output);
		previousInput = c.inputTotal;
	}
	return round6(total);
}

function mustPrice(prices: PriceTable, key: string): ModelPrice {
	const p = prices[key];
	if (!p) throw new Error(`No price for model "${key}" in pricing.yaml`);
	return p;
}
