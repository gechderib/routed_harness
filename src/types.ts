/**
 * Shared domain types. Nothing in this file (or in signals/, engines/, cost/, policy/, observe/)
 * imports Pi: only src/index.ts and src/adapter/ do. That is what makes decisions replayable.
 */

/** Pi's thinking levels, weakest to strongest. */
export const EFFORTS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

/** A model in the allowed pool, as declared in policy.yaml. `key` is the short name used everywhere. */
export interface PoolModel {
	key: string;
	provider: string;
	id: string;
	/** 1 = cheapest tier. Higher = stronger. */
	tier: number;
	defaultEffort: Effort;
	maxEffort: Effort;
	/** A backup is never chosen by an engine or a step rule: only the provider-trouble fallback uses it. */
	backupOnly: boolean;
	/**
	 * This model refuses another model's tool calls inside the current turn (Gemini's signature check),
	 * so a switch onto it is only made when a new turn has just opened.
	 */
	needsNewTurnToSwitchIn: boolean;
}

/** USD per million tokens, plus cache behaviour. Comes from pricing.yaml, never from the task. */
export interface ModelPrice {
	input: number;
	output: number;
	cacheRead: number;
	/** Price of writing the prefix into a new cache. Equals `input` for providers with no write premium. */
	cacheWrite: number;
	/** Seconds a cached prefix survives without a call. 0 = provider does not cache. */
	cacheLifetimeSec: number;
	/** Below this prefix size the provider does not cache at all. */
	minCacheableTokens: number;
	/** Does changing reasoning effort on the same model keep the cached prefix? */
	effortChangeKeepsCache: boolean;
	/** The provider's per-minute limits on this key, if any: requests are held back to stay under them (src/pace.ts). */
	rateLimit?: { requestsPerMinute?: number; inputTokensPerMinute?: number };
}

export interface ModelChoice {
	model: string; // PoolModel.key
	effort: Effort;
}

/** What the session has shown so far. Built only from Pi events, never from the task text. */
export interface Signals {
	/** 0 for the first LLM call of the session. */
	callIndex: number;
	/** Tokens the next call must send again (last call's whole input plus its output). */
	prefixTokens: number;
	/** Tokens Pi has added since the last call (tool results), estimated from their length. Not yet cached anywhere. */
	appendedTokens?: number;
	/** Average output tokens per call so far (used to price the next call). */
	avgOutputTokens: number;
	/** Median output of the calls so far; absent in traces written before policy 1.4.0. */
	medianOutputTokens?: number;
	/** Seconds since the previous LLM call finished; null before the first call. */
	secondsSinceLastCall: number | null;
	/** True if Pi compacted the conversation since the previous call: the cache is gone. */
	compactedSinceLastCall: boolean;
	/** Non-test shell commands that exited non-zero, within the recent window. */
	failedCommands: number;
	/** Test runs that failed, within the recent window. */
	failedTestRuns: number;
	/** Largest number of edits to one file since tests last passed. */
	maxEditsSameFile: number;
	/** Turns since the last progress (first edit of a new file, or a passing test run). 0 before any edit. */
	turnsWithoutProgress: number;
	/** Consecutive most-recent turns with no tool error. */
	cleanTurns: number;
	/** Sensitive path patterns (from policy) the session has touched. Sticky for the whole task. */
	sensitiveHits: string[];
	taskCostUsd: number;
	medianLatencyMs: number | null;
	switchesSoFar: number;
	callsSinceLastSwitch: number;
	/** Completed calls in a row on the model now in use. */
	callsOnCurrentModel: number;
	/** Cached input tokens the provider reported on the latest call; null before any call on this model. */
	lastCachedInputTokens: number | null;
	/** The provider refused the latest call(s); null once a call succeeds. */
	/** Total input (cached and uncached) of the last completed call on the current model; null before one. */
	lastInputTokens?: number | null;
	providerFailure: ProviderFailure | null;
	/** The most recent refused call, kept after later successes: lets the router wait before going back to a model that just refused. */
	lastRefusal: { model: string; secondsAgo: number } | null;
}

/** Why a provider refused a call, read from its error text. */
export type FailureKind = "rate_limit" | "overloaded" | "rejected" | "other";

export interface ProviderFailure {
	model: string; // PoolModel.key
	kind: FailureKind;
	/** Failed calls in a row on this model. */
	consecutive: number;
}

export interface EngineInput {
	signals: Signals;
	current: ModelChoice | null;
	pool: PoolModel[];
	/** The user's request. Only LLM-backed engines read it; it is untrusted text. */
	taskText: string;
}

/** An engine's answer. It is advice: the policy may follow, ignore or override it. */
export interface Advice {
	engine: string;
	model: string;
	effort: Effort;
	/** 0..1 */
	confidence: number;
	reason: string;
}

export interface DecisionEngine {
	readonly name: string;
	readonly usesLlm: boolean;
	suggest(input: EngineInput): Promise<Advice>;
}

/** Stay-versus-switch price of the next call, computed before any switch. */
export interface SwitchEstimate {
	prefixTokens: number;
	/** Tool output added since the last call; billed at the full input price even on a warm cache. */
	appendedTokens: number;
	expectedOutputTokens: number;
	cacheWarm: boolean;
	/** Part of the prefix priced as a cache read (0 when cold); absent in traces written before policy 1.4.0. */
	cachedShare?: number;
	/** Why the cache is considered warm or cold, in plain words. */
	cacheState: string;
	stay: ModelChoice | null;
	stayUsd: number | null;
	candidate: ModelChoice;
	switchUsd: number;
	/** Following calls needed before the switch is cheaper overall; null = never pays back on price. */
	paybackCalls: number | null;
}

export type Action = "start" | "stay" | "switch_model" | "change_effort";

export interface Decision {
	choice: ModelChoice;
	action: Action;
	/** Id of the policy rule that determined the outcome (matches a heading in POLICY.md). */
	rule: string;
	/** Every rule that changed or blocked the candidate, in order. */
	rulesFired: string[];
	/** One plain-words sentence for the engineer. */
	explanation: string;
	/** What this change throws away (cache, thinking blocks); empty when staying. */
	loses: string[];
}

/** Token usage as the provider reported it, plus our list-price costing of it. */
export interface ActualUsage {
	provider: string;
	model: string;
	effort: string | null;
	uncachedInput: number;
	cacheRead: number;
	cacheWrite: number;
	output: number;
	/** Cost Pi computed from its catalog (0 on free models). */
	reportedCostUsd: number;
	/** Cost at pricing.yaml list prices. */
	listCostUsd: number;
	latencyMs: number | null;
}

/** One line of the JSONL trace. */
export interface TraceRecord {
	schema: 1;
	ts: string;
	session: string;
	taskId: string | null;
	seq: number;
	level: "call" | "subtask";
	reason: string;
	engine: {
		name: string;
		usesLlm: boolean;
		input: Omit<EngineInput, "pool" | "taskText"> & { taskTextChars: number };
		output: Advice;
		latencyMs: number;
	};
	policy: {
		version: string;
		rule: string;
		rulesFired: string[];
		action: Action;
		explanation: string;
	};
	estimate: SwitchEstimate;
	previous: ModelChoice | null;
	chosen: ModelChoice;
	loses: string[];
	/** Filled when the provider's response arrives; null if the call never completed. */
	actual: ActualUsage | null;
	/** Set when the provider refused the call (then `actual` stays null). */
	error?: { kind: FailureKind; message: string };
	/** Only in traces written before policy 1.5.0, when the plugin still marked replayed tool calls in the request. */
	contextRepair?: { what: string; toolCallsMarked: number };
	/** True when the request opens a new turn (its last message is a user message). Absent before policy 1.5.0. */
	turnOpen?: boolean;
	/** True when the router itself opened that turn with its handoff note. */
	handoffNote?: boolean;
	/** Sub-task only: what the child received instead of the history. */
	subtask?: {
		specChars: number;
		specSha256: string;
		parentPrefixTokens: number;
	};
	/** Filled after the run by eval/collect.ts from Harbor's verifier result. */
	outcome: "passed" | "failed" | null;
}
