/**
 * Request pacing for providers with per-minute limits (free tiers).
 *
 * Pi does not retry Google's free-tier 429 ("check your plan and billing details" reads to it as a
 * billing error), so one request over the limit ends the whole task. The pacer waits before a
 * request instead, so the limit is never reached. Limits come from pricing.yaml (`rate_limit`);
 * a model without one is never delayed. Pure: the caller supplies the clock and does the sleeping.
 */
export interface RateLimit {
	requestsPerMinute?: number;
	inputTokensPerMinute?: number;
}

/** A little over a minute: the provider's window and ours do not start at the same instant. */
export const WINDOW_MS = 65_000;

export class Pacer {
	private sent = new Map<string, { atMs: number; tokens: number }[]>();
	constructor(private limits: Record<string, RateLimit | undefined>) {}

	private recent(model: string, nowMs: number) {
		const list = (this.sent.get(model) ?? []).filter((s) => nowMs - s.atMs < WINDOW_MS);
		this.sent.set(model, list);
		return list;
	}

	/** Milliseconds to wait before sending a request of about `tokens` input tokens to `model`. 0 = send now. */
	waitMs(model: string, tokens: number, nowMs: number): number {
		const limit = this.limits[model];
		if (!limit) return 0;
		const list = this.recent(model, nowMs);
		let wait = 0;
		const rpm = limit.requestsPerMinute;
		if (rpm != null && list.length >= rpm) {
			// Wait until enough of the oldest requests have left the window.
			wait = Math.max(wait, list[list.length - rpm].atMs + WINDOW_MS - nowMs);
		}
		const tpm = limit.inputTokensPerMinute;
		if (tpm != null) {
			let used = list.reduce((n, s) => n + s.tokens, 0);
			// A request larger than the whole budget is sent once the window is empty: waiting longer cannot help.
			for (const s of list) {
				if (used + tokens <= tpm) break;
				used -= s.tokens;
				wait = Math.max(wait, s.atMs + WINDOW_MS - nowMs);
			}
		}
		return Math.max(0, wait);
	}

	/** Call when the request is sent (refused requests count against the provider's limit too). */
	record(model: string, tokens: number, nowMs: number): void {
		this.recent(model, nowMs).push({ atMs: nowMs, tokens });
	}
}

export const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Wait as long as the limit requires, then record the request. Returns the milliseconds waited. */
export async function pace(pacer: Pacer, model: string, tokens: number, now: () => number = Date.now, wait = sleep): Promise<number> {
	const start = now();
	for (let ms = pacer.waitMs(model, tokens, now()); ms > 0; ms = pacer.waitMs(model, tokens, now())) await wait(ms);
	pacer.record(model, tokens, now());
	return now() - start;
}
