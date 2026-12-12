/**
 * Pi extension for configurations A and B only: holds requests back to stay under the provider's
 * per-minute limits (pricing.yaml `rate_limit`), with the same code the plugin uses (src/pace.ts).
 * It never routes and never changes a request: it waits, then lets Pi send what Pi built.
 * Without it a free-tier key ends every task at its first 429, which Pi does not retry.
 * Waits are logged to pace.jsonl so eval/collect.ts can take them out of latency.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Pacer, pace } from "../src/pace.ts";
import { parsePolicy, parsePricing } from "../src/policy/schema.ts";

export default function pacerOnly(pi: ExtensionAPI) {
	const home = process.env.ROUTER_HOME ?? "/tmp/routed-harness";
	const policy = parsePolicy(readFileSync(join(home, "policy.yaml"), "utf8"));
	const prices = parsePricing(readFileSync(join(home, "pricing.yaml"), "utf8"), policy);
	const runFile = join(home, "run.json");
	const logDir: string | undefined = process.env.ROUTER_TRACE_DIR ?? (existsSync(runFile) ? JSON.parse(readFileSync(runFile, "utf8")).traceDir : undefined);
	const pacer = new Pacer(Object.fromEntries(policy.pool.map((m) => [m.key, prices[m.key].rateLimit])));
	let requestTokens = 0;

	// Read-only: the size of the request Pi is about to send (4 characters per token).
	pi.on("context_with_system", (event) => {
		requestTokens = Math.ceil(JSON.stringify(event.messages).length / 4);
	});
	// Fired before every provider HTTP call, retries included. Nothing is changed: the handler only waits.
	pi.on("before_provider_headers", async (_event, ctx) => {
		const key = policy.pool.find((m) => m.provider === ctx.model?.provider && m.id === ctx.model?.id)?.key;
		if (!key) return;
		const waitedMs = await pace(pacer, key, requestTokens);
		if (waitedMs > 0 && logDir) {
			try {
				mkdirSync(logDir, { recursive: true });
				appendFileSync(join(logDir, "pace.jsonl"), `${JSON.stringify({ atMs: Date.now(), model: key, waitedMs })}\n`);
			} catch {
				// a log that cannot be written must not break the run
			}
		}
	});
}
