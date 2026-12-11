/**
 * The policy: the only place a routing decision is made. Pure function, no Pi, no I/O.
 *
 * Rules run in the order below. Each rule id is a heading in POLICY.md.
 * The sensitive-path floor runs LAST, after the engine's advice and every other rule,
 * so nothing upstream (engine, task text, budgets) can push a decision under a floor.
 */
import { estimateSwitch, type PriceTable } from "../cost/estimator.ts";
import { isTransient } from "../signals/failures.ts";
import { type Advice, type Decision, EFFORTS, type Effort, type ModelChoice, type PoolModel, type Signals, type SwitchEstimate } from "../types.ts";
import type { Policy } from "./schema.ts";

export type RouteReason = "user" | "continuation" | "retry" | "direct";

export interface PolicyInput {
	policy: Policy;
	prices: PriceTable;
	signals: Signals;
	current: ModelChoice | null;
	advice: Advice;
	reason: RouteReason;
	/** True when the request opens a new turn (its last message is a user message). Default true. */
	turnOpen?: boolean;
}

export interface PolicyOutput {
	decision: Decision;
	estimate: SwitchEstimate;
}

const effortIdx = (e: Effort) => EFFORTS.indexOf(e);
const same = (a: ModelChoice, b: ModelChoice) => a.model === b.model && a.effort === b.effort;

export function firedSignals(policy: Policy, s: Signals): string[] {
	const u = policy.stepUp;
	const fired: string[] = [];
	if (s.failedCommands >= u.failedCommands) fired.push(`${s.failedCommands} failed commands`);
	if (s.failedTestRuns >= u.failedTestRuns) fired.push(`${s.failedTestRuns} failed test runs`);
	if (s.maxEditsSameFile >= u.editsToSameFile) fired.push(`one file edited ${s.maxEditsSameFile} times`);
	if (s.turnsWithoutProgress >= u.turnsWithoutProgress) fired.push(`${s.turnsWithoutProgress} turns without progress`);
	return fired;
}

export function floorTier(policy: Policy, s: Signals): number {
	return Math.max(0, ...policy.sensitivePaths.filter((p) => s.sensitiveHits.includes(p.path)).map((p) => p.minTier));
}

export function decide(input: PolicyInput): PolicyOutput {
	const { policy, prices, signals, current, advice, reason } = input;
	const pool = policy.pool; // every allowed model: used to look one up by key
	const routable = policy.routable; // what advice and the step rules may choose from
	const byKey = (key: string): PoolModel => {
		const m = pool.find((p) => p.key === key);
		if (!m) throw new Error(`Model "${key}" is not in the policy's allowed models`);
		return m;
	};
	const tier = (c: ModelChoice) => byKey(c.model).tier;
	const rank = (c: ModelChoice) => tier(c) * 100 + effortIdx(c.effort);
	const cheapestAtOrAbove = (t: number): PoolModel => routable.find((m) => m.tier >= t) ?? routable[routable.length - 1];
	const atDefault = (m: PoolModel): ModelChoice => ({
		model: m.key,
		effort: m.defaultEffort,
	});

	const fired: string[] = [];
	const notes: string[] = [];
	let considered: ModelChoice | null = null;

	// allowed-models: advice naming a model outside the pool is discarded; effort is clamped.
	const adviceModel = routable.find((m) => m.key === advice.model);
	const adv: ModelChoice | null = adviceModel
		? {
				model: adviceModel.key,
				effort: EFFORTS[Math.min(effortIdx(advice.effort), effortIdx(adviceModel.maxEffort))],
			}
		: null;
	if (!adv) fired.push("allowed-models");
	const adviceTrusted = adv != null && advice.confidence >= policy.noSwitch.minEngineConfidence;

	let cand: ModelChoice;

	if (!current) {
		// start: nothing is cached yet, so any allowed model costs the same to begin with.
		cand = atDefault(byKey(policy.startModel));
		fired.push("start");
		if (adviceTrusted && adv && !same(adv, cand)) {
			cand = adv;
			fired.push("engine-advice");
			notes.push(`the ${advice.engine} engine suggested it (${advice.reason})`);
		}
	} else if (reason === "retry" || reason === "direct") {
		// retry-stays / direct-stays: a retry or a housekeeping request (e.g. a compaction summary) keeps the model.
		cand = current;
		fired.push(reason === "retry" ? "retry-stays" : "direct-stays");

		// provider-trouble-fallback: the provider keeps refusing this model, so the retry goes elsewhere.
		const f = signals.providerFailure;
		if (reason === "retry" && f && f.model === current.model && isTransient(f.kind) && f.consecutive >= policy.providerTrouble.failuresBeforeFallback) {
			const why = `${current.model} was refused ${f.consecutive} times in a row (${f.kind === "rate_limit" ? "too many requests" : "provider overloaded"})`;
			const floorNow = floorTier(policy, signals);
			// A different provider first (the same one is probably in trouble too), then any other model that meets the floor.
			const here = byKey(current.model);
			const others = pool.filter((m) => m.key !== current.model && m.tier >= floorNow);
			const other = others.find((m) => m.provider !== here.provider) ?? others[0];
			if (!other) {
				notes.push(`${why}; kept retrying it because no other allowed model meets tier ${floorNow}`);
			} else if (signals.switchesSoFar >= policy.noSwitch.maxSwitchesPerTask) {
				considered = atDefault(other);
				fired.push("switch-limit");
				notes.push(`${why}; did not move: already switched ${signals.switchesSoFar} times this task`);
			} else if (other.tier > byKey(current.model).tier && signals.taskCostUsd >= policy.costCeilingUsd) {
				considered = atDefault(other);
				fired.push("cost-ceiling");
				notes.push(`${why}; did not move up: the task has spent $${signals.taskCostUsd.toFixed(2)}, ceiling is $${policy.costCeilingUsd.toFixed(2)}`);
			} else {
				cand = atDefault(other);
				fired.push("provider-trouble-fallback");
				notes.push(`${why}, so the retry goes to ${other.key}`);
			}
		}
	} else {
		cand = current;

		// backup-return: a backup only covers for a failing provider. After the spacing window, go back to the start model.
		const start = byKey(policy.startModel);
		const startRefusedRecently = signals.lastRefusal?.model === start.key && signals.lastRefusal.secondsAgo < policy.providerTrouble.retryStartModelAfterSec;
		if (byKey(current.model).backupOnly && signals.callsSinceLastSwitch >= policy.noSwitch.minCallsBetweenSwitches && !startRefusedRecently) {
			cand = atDefault(byKey(policy.startModel));
			fired.push("backup-return");
			notes.push(`${current.model} was only a stand-in while ${policy.startModel} was refusing calls; trying ${policy.startModel} again`);
		}

		// engine-advice / ignore-low-confidence / step-down-needs-clean-run
		if (adv && !same(adv, current) && !fired.includes("backup-return")) {
			if (!adviceTrusted) {
				fired.push("ignore-low-confidence");
				notes.push(`ignored the engine's advice (confidence ${advice.confidence.toFixed(2)} is under ${policy.noSwitch.minEngineConfidence})`);
			} else if (rank(adv) > rank(current)) {
				cand = adv;
				fired.push("engine-advice");
				notes.push(`the ${advice.engine} engine suggested stepping up (${advice.reason})`);
			} else if (advice.confidence < policy.stepDown.minEngineConfidence || signals.cleanTurns < policy.stepDown.cleanTurns) {
				considered = adv;
				fired.push("step-down-needs-clean-run");
				notes.push(
					`did not step down: needs ${policy.stepDown.cleanTurns} trouble-free turns (have ${signals.cleanTurns}) and engine confidence ${policy.stepDown.minEngineConfidence} (have ${advice.confidence.toFixed(2)})`,
				);
			} else {
				cand = adv;
				fired.push("engine-advice");
				notes.push(`the ${advice.engine} engine suggested stepping down (${advice.reason})`);
			}
		}

		// step-up-on-signals: the run itself shows trouble.
		const trouble = firedSignals(policy, signals);
		if (trouble.length >= policy.stepUp.signalsNeeded) {
			const cur = byKey(current.model);
			const next = routable.find((m) => m.tier > cur.tier);
			const target: ModelChoice = next
				? atDefault(next)
				: {
						model: cur.key,
						effort: EFFORTS[Math.min(effortIdx(current.effort) + 1, effortIdx(cur.maxEffort))],
					};
			// Also fires when the engine already asked for the same step: the run's own evidence is the stronger reason.
			if (rank(target) > rank(cand) || (same(target, cand) && !same(cand, current))) {
				cand = target;
				fired.push("step-up-on-signals");
				notes.push(`the run is struggling: ${trouble.join(", ")}`);
			}
		}

		// cost-ceiling: over budget, no more step-ups.
		if (rank(cand) > rank(current) && signals.taskCostUsd >= policy.costCeilingUsd) {
			considered = cand;
			cand = current;
			fired.push("cost-ceiling");
			notes.push(`did not step up: the task has spent $${signals.taskCostUsd.toFixed(2)}, ceiling is $${policy.costCeilingUsd.toFixed(2)}`);
		}

		// latency-target: calls are already slow, do not raise effort.
		if (cand.model === current.model && effortIdx(cand.effort) > effortIdx(current.effort) && signals.medianLatencyMs != null && signals.medianLatencyMs > policy.latencyTargetMs) {
			considered = cand;
			cand = current;
			fired.push("latency-target");
			notes.push(`did not raise effort: median call takes ${signals.medianLatencyMs} ms, target is ${policy.latencyTargetMs} ms`);
		}

		// no-switch rules
		if (!same(cand, current)) {
			const est = estimateSwitch(signals, current, cand, prices);
			const goingDown = rank(cand) < rank(current);
			if (signals.switchesSoFar >= policy.noSwitch.maxSwitchesPerTask) {
				considered = cand;
				cand = current;
				fired.push("switch-limit");
				notes.push(`did not switch: already switched ${signals.switchesSoFar} times this task`);
			} else if (signals.switchesSoFar > 0 && signals.callsSinceLastSwitch < policy.noSwitch.minCallsBetweenSwitches) {
				considered = cand;
				cand = current;
				fired.push("switch-spacing");
				notes.push(`did not switch: only ${signals.callsSinceLastSwitch} calls since the last switch`);
			} else if (goingDown && est.cacheWarm && (est.paybackCalls == null || est.paybackCalls > policy.stepDown.paybackWithinCalls)) {
				considered = cand;
				cand = current;
				fired.push("step-down-must-pay-back");
				const times = est.stayUsd ? (est.switchUsd / est.stayUsd).toFixed(1) : "?";
				notes.push(
					`did not step down: the cache is warm, switching would make the next call ${times}x dearer ($${est.switchUsd.toFixed(4)} vs $${(est.stayUsd ?? 0).toFixed(4)}) and ${
						est.paybackCalls == null ? "never pays back" : `needs ${est.paybackCalls} calls to pay back`
					}`,
				);
			}
		}
	}

	// switch-waits-for-turn: some models refuse another model's tool calls inside the current turn.
	// A switch onto one of them is held back until a new turn opens (the adapter then opens one).
	if (current && cand.model !== current.model && byKey(cand.model).needsNewTurnToSwitchIn && input.turnOpen === false) {
		considered = cand;
		notes.push(`held the switch to ${cand.model} for one call: it only accepts another model's tool calls from an earlier turn, so the router opens a new turn first`);
		cand = current;
		fired.push("switch-waits-for-turn");
	}

	// sensitive-floor: ALWAYS LAST. Raises, never lowers.
	const floor = floorTier(policy, signals);
	if (byKey(cand.model).tier < floor) {
		cand = atDefault(cheapestAtOrAbove(floor));
		fired.push("sensitive-floor");
		notes.push(`this task touches ${signals.sensitiveHits.join(", ")}, which requires tier ${floor} or higher`);
	}

	const action: Decision["action"] = !current ? "start" : same(cand, current) ? "stay" : cand.model !== current.model ? "switch_model" : "change_effort";
	const estimate = estimateSwitch(signals, current, action === "stay" && considered ? considered : cand, prices);

	const loses: string[] = [];
	if (current && action === "switch_model") {
		if (estimate.cacheWarm) loses.push(`warm prompt cache on ${current.model} (${estimate.prefixTokens} tokens are re-billed as a cache write on ${cand.model})`);
		loses.push(`thinking blocks produced by ${current.model} (Pi drops another model's thinking after a switch)`);
	} else if (current && action === "change_effort" && !prices[cand.model].effortChangeKeepsCache && estimate.cacheWarm) {
		loses.push(`warm prompt cache on ${current.model} (this provider ties the cached prefix to the effort level)`);
	}

	const rule = fired.length ? fired[fired.length - 1] : "stay";
	const head =
		action === "start"
			? `Started on ${cand.model} (${cand.effort})`
			: action === "stay"
				? `Stayed on ${cand.model} (${cand.effort})`
				: action === "switch_model"
					? `Switched ${current?.model} -> ${cand.model} (${cand.effort})`
					: `Changed effort on ${cand.model}: ${current?.effort} -> ${cand.effort}`;
	const money =
		action === "switch_model" || action === "change_effort"
			? ` Next call est. $${estimate.switchUsd.toFixed(4)} vs $${(estimate.stayUsd ?? 0).toFixed(4)} staying (${estimate.cacheState}).`
			: "";
	const explanation = `${head}${notes.length ? `: ${notes.join("; ")}` : ""}.${money}`;

	return {
		decision: {
			choice: cand,
			action,
			rule,
			rulesFired: fired,
			explanation,
			loses,
		},
		estimate,
	};
}
