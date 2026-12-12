/** Trace files: one JSONL line per decision, plus the receipt and a "plugin loaded" marker. */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TraceRecord } from "../types.ts";

export class TraceWriter {
	constructor(
		readonly dir: string,
		private readonly sessionId: string,
	) {
		mkdirSync(dir, { recursive: true });
	}

	get decisionsPath(): string {
		return join(this.dir, `decisions-${this.sessionId}.jsonl`);
	}

	/** A trace that cannot be written must never break the agent's run: report once and carry on. */
	write = (record: TraceRecord): void => {
		try {
			appendFileSync(this.decisionsPath, `${JSON.stringify(record)}\n`);
		} catch (e) {
			if (!this.warned) console.error(`routed-harness: cannot write trace to ${this.decisionsPath}: ${e instanceof Error ? e.message : e}`);
			this.warned = true;
		}
	};
	private warned = false;

	/** Proof that the plugin was loaded in this run (requirement 9). */
	markLoaded(info: Record<string, unknown>): void {
		appendFileSync(join(this.dir, "loaded.jsonl"), `${JSON.stringify({ ts: new Date().toISOString(), event: "plugin_loaded", session: this.sessionId, ...info })}\n`);
	}

	/** One line per request held back for a provider's rate limit; eval/collect.ts takes the wait out of latency. */
	pace(entry: { atMs: number; model: string; waitedMs: number }): void {
		try {
			appendFileSync(join(this.dir, "pace.jsonl"), `${JSON.stringify(entry)}\n`);
		} catch {
			// same rule as write(): never break the run
		}
	}

	writeReceipt(receipt: unknown, text: string): void {
		writeFileSync(join(this.dir, `receipt-${this.sessionId}.json`), `${JSON.stringify(receipt, null, 2)}\n`);
		writeFileSync(join(this.dir, `receipt-${this.sessionId}.txt`), `${text}\n`);
	}
}
