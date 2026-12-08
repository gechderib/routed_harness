/**
 * Session signals: a running summary of what actually happened in the run.
 * Starts empty, is updated by events the adapter forwards, and is read before every decision.
 * It never looks at the task text and it never changes a model by itself.
 */
import type { Signals } from "../types.ts";

/** Turns kept in the "recent" window for failure counts. */
export const WINDOW_TURNS = 8;

const TEST_COMMAND = /\b(pytest|py\.test|tox|nox|unittest|nose2?|go test|cargo test|npm (run )?test|yarn test|pnpm test|jest|vitest|mocha|mvn test|gradle test|make (test|check)|rspec|phpunit|ctest)\b/;

export type SessionEvent =
	| { type: "bash"; command: string; isError: boolean }
	| { type: "edit"; path: string; isError: boolean }
	| { type: "read"; path: string }
	| { type: "turn_end" }
	| { type: "compaction" }
	| { type: "call_end"; atMs: number; inputTotal: number; output: number; costUsd: number; latencyMs: number | null }
	| { type: "decision"; atMs: number; switched: boolean }
	/** Spend outside the main conversation (a sub-task): counts toward the task's cost ceiling only. */
	| { type: "extra_cost"; costUsd: number };

interface TurnTally {
	failedCommands: number;
	failedTestRuns: number;
	errors: number;
	progress: boolean;
}

const emptyTurn = (): TurnTally => ({ failedCommands: 0, failedTestRuns: 0, errors: 0, progress: false });

export class SessionState {
	private calls = 0;
	private prefixTokens = 0;
	private outputTotal = 0;
	private lastCallEndMs: number | null = null;
	private compacted = false;
	private turn: TurnTally = emptyTurn();
	private recent: TurnTally[] = [];
	private editsPerFile = new Map<string, number>();
	private anyEdit = false;
	private turnsWithoutProgress = 0;
	private cleanTurns = 0;
	private sensitive = new Set<string>();
	private costUsd = 0;
	private latencies: number[] = [];
	private switches = 0;
	private callsSinceSwitch = 0;

	constructor(private readonly sensitivePatterns: string[] = []) {}

	apply(e: SessionEvent): void {
		switch (e.type) {
			case "bash": {
				this.noteSensitive(e.command);
				const isTest = TEST_COMMAND.test(e.command);
				if (e.isError) {
					this.turn.errors++;
					if (isTest) this.turn.failedTestRuns++;
					else this.turn.failedCommands++;
				} else if (isTest) {
					// Tests pass: the work is moving. Forget the repeated-edit and failure history.
					this.turn.progress = true;
					this.editsPerFile.clear();
					this.recent = [];
					this.turn.failedCommands = 0;
					this.turn.failedTestRuns = 0;
				}
				break;
			}
			case "edit": {
				this.noteSensitive(e.path);
				if (e.isError) {
					this.turn.errors++;
					break;
				}
				const n = (this.editsPerFile.get(e.path) ?? 0) + 1;
				this.editsPerFile.set(e.path, n);
				if (n === 1) this.turn.progress = true;
				this.anyEdit = true;
				break;
			}
			case "read":
				this.noteSensitive(e.path);
				break;
			case "turn_end": {
				if (this.turn.progress) this.turnsWithoutProgress = 0;
				else if (this.anyEdit) this.turnsWithoutProgress++;
				this.cleanTurns = this.turn.errors === 0 ? this.cleanTurns + 1 : 0;
				this.recent.push(this.turn);
				if (this.recent.length > WINDOW_TURNS) this.recent.shift();
				this.turn = emptyTurn();
				break;
			}
			case "compaction":
				this.compacted = true;
				break;
			case "call_end":
				this.calls++;
				this.prefixTokens = e.inputTotal + e.output;
				this.outputTotal += e.output;
				this.lastCallEndMs = e.atMs;
				this.costUsd += e.costUsd;
				if (e.latencyMs != null) this.latencies.push(e.latencyMs);
				break;
			case "extra_cost":
				this.costUsd += e.costUsd;
				break;
			case "decision":
				// A decision consumes the "compacted since last call" flag.
				this.compacted = false;
				if (e.switched) {
					this.switches++;
					this.callsSinceSwitch = 0;
					// The new model gets a fresh start: trouble counters restart after a switch.
					this.recent = [];
					this.turn = emptyTurn();
					this.editsPerFile.clear();
					this.turnsWithoutProgress = 0;
				} else this.callsSinceSwitch++;
				break;
		}
	}

	snapshot(nowMs: number): Signals {
		const window = [...this.recent, this.turn];
		const sum = (f: (t: TurnTally) => number) => window.reduce((a, t) => a + f(t), 0);
		return {
			callIndex: this.calls,
			prefixTokens: this.prefixTokens,
			avgOutputTokens: this.calls ? Math.round(this.outputTotal / this.calls) : 0,
			secondsSinceLastCall: this.lastCallEndMs == null ? null : Math.max(0, (nowMs - this.lastCallEndMs) / 1000),
			compactedSinceLastCall: this.compacted,
			failedCommands: sum((t) => t.failedCommands),
			failedTestRuns: sum((t) => t.failedTestRuns),
			maxEditsSameFile: Math.max(0, ...this.editsPerFile.values()),
			turnsWithoutProgress: this.turnsWithoutProgress,
			cleanTurns: this.cleanTurns,
			sensitiveHits: [...this.sensitive].sort(),
			taskCostUsd: round6(this.costUsd),
			medianLatencyMs: median(this.latencies),
			switchesSoFar: this.switches,
			callsSinceLastSwitch: this.callsSinceSwitch,
		};
	}

	private noteSensitive(text: string): void {
		for (const p of this.sensitivePatterns) if (matchesSensitive(text, p)) this.sensitive.add(p);
	}
}

/** "payments/" matches any path or command that names a `payments` directory. */
export function matchesSensitive(text: string, pattern: string): boolean {
	const dir = pattern.replace(/^\.?\/+/, "").replace(/\/+$/, "");
	if (!dir) return false;
	const escaped = dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return new RegExp(`(^|[\\s/"'=:])${escaped}(/|$|[\\s"'])`).test(text);
}

export function median(xs: number[]): number | null {
	if (!xs.length) return null;
	const s = [...xs].sort((a, b) => a - b);
	const m = Math.floor(s.length / 2);
	return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

export const round6 = (x: number) => Math.round(x * 1e6) / 1e6;
