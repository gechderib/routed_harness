/**
 * The decision flow for one LLM call, with no Pi in sight:
 *
 *   signals -> engine advice -> cost estimate -> policy decision -> trace record
 *
 * The adapter calls `decideCall()` before each request, `recordUsage()` when the provider's
 * usage arrives, and `event()` for everything the session does in between.
 */
import { costOfUsage, type PriceTable } from "./cost/estimator.ts";
import { decide, type RouteReason } from "./policy/decide.ts";
import type { Policy } from "./policy/schema.ts";
import { classifyFailure } from "./signals/failures.ts";
import { type SessionEvent, SessionState } from "./signals/state.ts";
import type { ActualUsage, Decision, DecisionEngine, ModelChoice, TraceRecord } from "./types.ts";

export interface RouterDeps {
	policy: Policy;
	prices: PriceTable;
	engine: DecisionEngine;
	/** Receives each finished trace record (one JSONL line). */
	sink: (record: TraceRecord) => void;
	sessionId: string;
	taskId: string | null;
	now?: () => number;
}

/** Usage as the adapter read it from the provider's response. */
export interface ReportedUsage {
	provider: string;
	model: string;
	effort: string | null;
	input: number;
	cacheRead: number;
	cacheWrite: number;
	output: number;
	reportedCostUsd: number;
}

export class Router {
	readonly state: SessionState;
	readonly records: TraceRecord[] = [];
	current: ModelChoice | null = null;
	engine: DecisionEngine;
	private pending: { record: TraceRecord; startedMs: number } | null = null;
	private seq = 0;
	private readonly now: () => number;

	constructor(private readonly deps: RouterDeps) {
		this.engine = deps.engine;
		this.now = deps.now ?? Date.now;
		this.state = new SessionState(deps.policy.sensitivePaths.map((p) => p.path));
	}

	get policy(): Policy {
		return this.deps.policy;
	}
	get prices(): PriceTable {
		return this.deps.prices;
	}

	event(e: SessionEvent): void {
		this.state.apply(e);
	}

	/**
	 * `requestTokens` is the size Pi's request will have, estimated from its messages. It is used only
	 * until a call has reported real counts, so the first estimate does not price an empty prefix.
	 */
	async decideCall(reason: RouteReason, taskText: string, requestTokens = 0, turnOpen = true): Promise<Decision> {
		this.flush(); // a previous call that never reported usage
		const { policy, prices } = this.deps;
		const signals = this.state.snapshot(this.now());
		if (signals.callIndex === 0 && signals.prefixTokens === 0) signals.prefixTokens = requestTokens;
		const previous = this.current;

		const t0 = this.now();
		const advice = await this.engine.suggest({
			signals,
			current: previous,
			pool: policy.routable,
			taskText,
		});
		const engineLatencyMs = this.now() - t0;

		const { decision, estimate } = decide({
			policy,
			prices,
			signals,
			current: previous,
			advice,
			reason,
			turnOpen,
		});

		const record: TraceRecord = {
			schema: 1,
			ts: new Date(this.now()).toISOString(),
			session: this.deps.sessionId,
			taskId: this.deps.taskId,
			seq: this.seq++,
			level: "call",
			reason,
			engine: {
				name: this.engine.name,
				usesLlm: this.engine.usesLlm,
				input: { signals, current: previous, taskTextChars: taskText.length },
				output: advice,
				latencyMs: engineLatencyMs,
			},
			policy: {
				version: policy.version,
				rule: decision.rule,
				rulesFired: decision.rulesFired,
				action: decision.action,
				explanation: decision.explanation,
			},
			estimate,
			previous,
			chosen: decision.choice,
			loses: decision.loses,
			actual: null,
			outcome: null,
			turnOpen,
			...(turnOpen && this.handoffNoteQueued ? { handoffNote: true } : {}),
		};
		if (turnOpen) this.handoffNoteQueued = false;
		this.pending = { record, startedMs: this.now() };
		this.current = decision.choice;
		this.state.apply({
			type: "decision",
			atMs: this.now(),
			switched: decision.action === "switch_model" || decision.action === "change_effort",
		});
		return decision;
	}

	/** Time spent waiting for a provider's rate limit before the request went out is not latency. */
	notePaced(waitedMs: number): void {
		if (this.pending) this.pending.startedMs += waitedMs;
	}

	/** Called when the provider's response (with its token counts) has arrived. */
	recordUsage(u: ReportedUsage): void {
		const at = this.now();
		const latencyMs = this.pending ? at - this.pending.startedMs : null;
		const key = this.pending?.record.chosen.model ?? this.current?.model;
		const price = key ? this.deps.prices[key] : undefined;
		const list = price
			? costOfUsage(
					{
						uncachedInput: u.input,
						cacheRead: u.cacheRead,
						cacheWrite: u.cacheWrite,
						output: u.output,
					},
					price,
				).total
			: 0;
		const actual: ActualUsage = {
			provider: u.provider,
			model: u.model,
			effort: u.effort,
			uncachedInput: u.input,
			cacheRead: u.cacheRead,
			cacheWrite: u.cacheWrite,
			output: u.output,
			reportedCostUsd: u.reportedCostUsd,
			listCostUsd: list,
			latencyMs,
		};
		this.state.apply({
			type: "call_end",
			atMs: at,
			inputTotal: u.input + u.cacheRead + u.cacheWrite,
			cachedInput: u.cacheRead,
			output: u.output,
			costUsd: list,
			latencyMs,
		});
		if (!this.pending) return; // usage for a call we did not route (e.g. routing was off)
		this.pending.record.actual = actual;
		this.emit(this.pending.record);
		this.pending = null;
	}

	/** Called when the provider refused the call. Nothing was billed and no cache was read or written. */
	recordFailure(errorMessage: string | undefined): void {
		const key = this.pending?.record.chosen.model ?? this.current?.model;
		const kind = classifyFailure(errorMessage);
		if (key) this.state.apply({ type: "call_failed", model: key, kind, atMs: this.now() });
		if (!this.pending) return;
		this.pending.record.error = {
			kind,
			message: (errorMessage ?? "").slice(0, 1000),
		};
		this.emit(this.pending.record);
		this.pending = null;
	}

	/** True from the moment the adapter sends the handoff note until a call has seen the turn it opens. */
	handoffNoteQueued = false;

	/**
	 * Asked after each tool result, before Pi builds the next request: would the next decision want a
	 * model that only accepts a switch at the start of a turn? Nothing is recorded and no state moves.
	 */
	async wantsNewTurn(taskText: string): Promise<boolean> {
		if (!this.current || this.handoffNoteQueued) return false;
		const { policy, prices } = this.deps;
		const signals = this.state.snapshot(this.now());
		const advice = await this.engine.suggest({ signals, current: this.current, pool: policy.routable, taskText });
		const { decision } = decide({ policy, prices, signals, current: this.current, advice, reason: "continuation", turnOpen: false });
		const target = decision.rulesFired.includes("switch-waits-for-turn") ? true : policy.pool.find((m) => m.key === decision.choice.model);
		// Either the policy held a switch back, or the floor forced one through regardless.
		return target === true || (decision.choice.model !== this.current.model && !!target && target.needsNewTurnToSwitchIn);
	}

	/** Write out a decision whose call never reported usage (aborted, errored, or session ended). */
	flush(): void {
		if (!this.pending) return;
		this.emit(this.pending.record);
		this.pending = null;
	}

	/** Records written outside the per-call flow (sub-tasks). */
	addRecord(record: Omit<TraceRecord, "seq" | "session" | "taskId" | "schema">): TraceRecord {
		const full: TraceRecord = {
			schema: 1,
			session: this.deps.sessionId,
			taskId: this.deps.taskId,
			seq: this.seq++,
			...record,
		};
		this.emit(full);
		return full;
	}

	private emit(record: TraceRecord): void {
		this.records.push(record);
		this.deps.sink(record);
	}
}
