/**
 * Runs a sub-task in a fresh `pi` process (fresh context, no session file, no extensions).
 * Process handling follows Pi's own example, examples/extensions/subagent/index.ts (MIT,
 * (c) Earendil Works): `--mode json -p --no-session` and summing usage from `message_end` events.
 * The spec format, model choice, pricing and trace record are ours.
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { basename } from "node:path";

export interface ChildResult {
	ok: boolean;
	text: string;
	error?: string;
	calls: number;
	usage: {
		input: number;
		output: number;
		cacheRead: number;
		cacheWrite: number;
		cost: number;
	};
	model?: string;
	provider?: string;
	durationMs: number;
}

function piInvocation(args: string[]): { command: string; args: string[] } {
	const script = process.argv[1];
	if (script && existsSync(script)) return { command: process.execPath, args: [script, ...args] };
	if (!/^(node|bun)(\.exe)?$/.test(basename(process.execPath).toLowerCase())) return { command: process.execPath, args };
	return { command: "pi", args };
}

export function runChild(opts: { provider: string; model: string; effort: string; spec: string; cwd: string; signal?: AbortSignal; timeoutMs: number }): Promise<ChildResult> {
	const started = Date.now();
	const result: ChildResult = {
		ok: false,
		text: "",
		calls: 0,
		usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 },
		durationMs: 0,
	};
	const args = ["--mode", "json", "-p", "--no-session", "--no-extensions", "--provider", opts.provider, "--model", opts.model, "--thinking", opts.effort, opts.spec];
	const { command, args: full } = piInvocation(args);

	return new Promise((resolve) => {
		let stderr = "";
		let buffer = "";
		let stopReason: string | undefined;
		const onLine = (line: string) => {
			if (!line.trim()) return;
			try {
				const event = JSON.parse(line);
				const m = event?.message;
				if (event?.type !== "message_end" || m?.role !== "assistant") return;
				result.calls++;
				result.usage.input += m.usage?.input ?? 0;
				result.usage.output += m.usage?.output ?? 0;
				result.usage.cacheRead += m.usage?.cacheRead ?? 0;
				result.usage.cacheWrite += m.usage?.cacheWrite ?? 0;
				result.usage.cost += m.usage?.cost?.total ?? 0;
				result.model = m.model;
				result.provider = m.provider;
				stopReason = m.stopReason;
				if (m.errorMessage) result.error = m.errorMessage;
				const text = (m.content ?? [])
					.filter((c: { type: string }) => c.type === "text")
					.map((c: { text: string }) => c.text)
					.join("\n");
				if (text) result.text = text;
			} catch {
				// not a JSON event line
			}
		};
		const proc = spawn(command, full, {
			cwd: opts.cwd,
			shell: false,
			stdio: ["ignore", "pipe", "pipe"],
		});
		const kill = () => proc.kill("SIGTERM");
		const timer = setTimeout(() => {
			result.error = `sub-task timed out after ${opts.timeoutMs} ms`;
			kill();
		}, opts.timeoutMs);
		opts.signal?.addEventListener("abort", kill, { once: true });
		proc.stdout.on("data", (d) => {
			const lines = (buffer + d.toString()).split("\n");
			buffer = lines.pop() ?? "";
			lines.forEach(onLine);
		});
		proc.stderr.on("data", (d) => {
			stderr += d.toString();
		});
		const finish = (code: number | null, spawnError?: Error) => {
			clearTimeout(timer);
			opts.signal?.removeEventListener("abort", kill);
			if (buffer) onLine(buffer);
			result.durationMs = Date.now() - started;
			if (spawnError) result.error = `could not start pi: ${spawnError.message}`;
			else if (code !== 0) result.error ??= `pi exited with code ${code}: ${stderr.slice(-400)}`;
			else if (stopReason === "error" || stopReason === "aborted") result.error ??= `sub-task ended with ${stopReason}`;
			result.ok = !result.error;
			resolve(result);
		};
		proc.on("error", (e) => finish(null, e));
		proc.on("close", (code) => finish(code));
	});
}
