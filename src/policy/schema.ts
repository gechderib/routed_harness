/** Shape of policy.yaml and pricing.yaml. Loading fails loudly on anything unexpected. */
import { parse } from "yaml";
import { z } from "zod";
import type { PriceTable } from "../cost/estimator.ts";
import { EFFORTS, type PoolModel } from "../types.ts";

const effort = z.enum(EFFORTS);

const policySchema = z
	.object({
		version: z.string().regex(/^\d+\.\d+\.\d+$/),
		models: z.record(
			z
				.object({
					provider: z.string(),
					id: z.string(),
					tier: z.number().int().min(1),
					default_effort: effort,
					max_effort: effort,
					backup_only: z.boolean().default(false),
					switch_in_needs_new_turn: z.boolean().default(false),
				})
				.strict(),
		),
		pinned_model: z.string(),
		start_model: z.string(),
		cost_ceiling_usd_per_task: z.number().positive(),
		latency_target_ms_per_call: z.number().positive(),
		sensitive_paths: z.array(z.object({ path: z.string().min(1), min_tier: z.number().int().min(1) }).strict()),
		step_up: z
			.object({
				signals_needed: z.number().int().min(1),
				failed_commands: z.number().int().min(1),
				failed_test_runs: z.number().int().min(1),
				edits_to_same_file: z.number().int().min(1),
				turns_without_progress: z.number().int().min(1),
			})
			.strict(),
		step_down: z
			.object({
				clean_turns: z.number().int().min(1),
				min_engine_confidence: z.number().min(0).max(1),
				payback_within_calls: z.number().int().min(0),
			})
			.strict(),
		no_switch: z
			.object({
				max_switches_per_task: z.number().int().min(0),
				min_calls_between_switches: z.number().int().min(0),
				min_engine_confidence: z.number().min(0).max(1),
			})
			.strict(),
		context: z.object({ handoff_note: z.string().min(1).max(300) }).strict(),
		provider_trouble: z
			.object({
				failures_before_fallback: z.number().int().min(1),
				retry_start_model_after_sec: z.number().int().min(0).default(300),
			})
			.strict(),
		subtask: z
			.object({
				default_model: z.string(),
				max_per_task: z.number().int().min(0),
			})
			.strict(),
	})
	.strict();

export interface Policy {
	version: string;
	/** Every allowed model, cheapest tier first, backups included. */
	pool: PoolModel[];
	/** The pool without backups: what engines and the step rules choose from. */
	routable: PoolModel[];
	pinnedModel: string;
	startModel: string;
	costCeilingUsd: number;
	latencyTargetMs: number;
	sensitivePaths: { path: string; minTier: number }[];
	stepUp: {
		signalsNeeded: number;
		failedCommands: number;
		failedTestRuns: number;
		editsToSameFile: number;
		turnsWithoutProgress: number;
	};
	stepDown: {
		cleanTurns: number;
		minEngineConfidence: number;
		paybackWithinCalls: number;
	};
	noSwitch: {
		maxSwitchesPerTask: number;
		minCallsBetweenSwitches: number;
		minEngineConfidence: number;
	};
	context: { handoffNote: string };
	providerTrouble: { failuresBeforeFallback: number; retryStartModelAfterSec: number };
	subtask: { defaultModel: string; maxPerTask: number };
}

export function parsePolicy(yamlText: string): Policy {
	const raw = policySchema.parse(parse(yamlText));
	const pool: PoolModel[] = Object.entries(raw.models)
		.map(([key, m]) => ({
			key,
			provider: m.provider,
			id: m.id,
			tier: m.tier,
			defaultEffort: m.default_effort,
			maxEffort: m.max_effort,
			backupOnly: m.backup_only,
			needsNewTurnToSwitchIn: m.switch_in_needs_new_turn,
		}))
		.sort((a, b) => a.tier - b.tier);
	const keys = new Set(pool.map((m) => m.key));
	for (const [field, key] of [
		["pinned_model", raw.pinned_model],
		["start_model", raw.start_model],
		["subtask.default_model", raw.subtask.default_model],
	] as const) {
		if (!keys.has(key)) throw new Error(`policy.yaml: ${field} "${key}" is not one of the allowed models`);
	}
	const routable = pool.filter((m) => !m.backupOnly);
	if (!routable.length) throw new Error("policy.yaml: every model is backup_only");
	for (const [field, key] of [
		["pinned_model", raw.pinned_model],
		["start_model", raw.start_model],
		["subtask.default_model", raw.subtask.default_model],
	] as const) {
		if (!routable.some((m) => m.key === key)) throw new Error(`policy.yaml: ${field} "${key}" must not be a backup_only model`);
	}
	const topTier = Math.max(...routable.map((m) => m.tier));
	for (const s of raw.sensitive_paths) {
		if (s.min_tier > topTier) throw new Error(`policy.yaml: floor for ${s.path} asks for tier ${s.min_tier} but the highest allowed tier is ${topTier}`);
	}
	return {
		version: raw.version,
		pool,
		routable,
		pinnedModel: raw.pinned_model,
		startModel: raw.start_model,
		costCeilingUsd: raw.cost_ceiling_usd_per_task,
		latencyTargetMs: raw.latency_target_ms_per_call,
		sensitivePaths: raw.sensitive_paths.map((s) => ({
			path: s.path,
			minTier: s.min_tier,
		})),
		stepUp: {
			signalsNeeded: raw.step_up.signals_needed,
			failedCommands: raw.step_up.failed_commands,
			failedTestRuns: raw.step_up.failed_test_runs,
			editsToSameFile: raw.step_up.edits_to_same_file,
			turnsWithoutProgress: raw.step_up.turns_without_progress,
		},
		stepDown: {
			cleanTurns: raw.step_down.clean_turns,
			minEngineConfidence: raw.step_down.min_engine_confidence,
			paybackWithinCalls: raw.step_down.payback_within_calls,
		},
		noSwitch: {
			maxSwitchesPerTask: raw.no_switch.max_switches_per_task,
			minCallsBetweenSwitches: raw.no_switch.min_calls_between_switches,
			minEngineConfidence: raw.no_switch.min_engine_confidence,
		},
		context: { handoffNote: raw.context.handoff_note },
		providerTrouble: {
			failuresBeforeFallback: raw.provider_trouble.failures_before_fallback,
			retryStartModelAfterSec: raw.provider_trouble.retry_start_model_after_sec,
		},
		subtask: {
			defaultModel: raw.subtask.default_model,
			maxPerTask: raw.subtask.max_per_task,
		},
	};
}

const priceSchema = z
	.object({
		as_of: z.string(),
		models: z.record(
			z
				.object({
					input: z.number().min(0),
					output: z.number().min(0),
					cache_read: z.number().min(0),
					cache_write: z.number().min(0),
					cache_lifetime_sec: z.number().min(0),
					min_cacheable_tokens: z.number().int().min(0),
					effort_change_keeps_cache: z.boolean(),
					rate_limit: z
						.object({ requests_per_minute: z.number().int().min(1).optional(), input_tokens_per_minute: z.number().int().min(1).optional() })
						.strict()
						.optional(),
				})
				.strict(),
		),
	})
	.strict();

export function parsePricing(yamlText: string, policy: Policy): PriceTable {
	const raw = priceSchema.parse(parse(yamlText));
	const table: PriceTable = {};
	for (const m of policy.pool) {
		const p = raw.models[m.key];
		if (!p) throw new Error(`pricing.yaml: no price for allowed model "${m.key}"`);
		table[m.key] = {
			input: p.input,
			output: p.output,
			cacheRead: p.cache_read,
			cacheWrite: p.cache_write,
			cacheLifetimeSec: p.cache_lifetime_sec,
			minCacheableTokens: p.min_cacheable_tokens,
			effortChangeKeepsCache: p.effort_change_keeps_cache,
			...(p.rate_limit ? { rateLimit: { requestsPerMinute: p.rate_limit.requests_per_minute, inputTokensPerMinute: p.rate_limit.input_tokens_per_minute } } : {}),
		};
	}
	return table;
}
