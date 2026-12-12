/**
 * PI ADAPTER: the only file that imports Pi.
 *
 * It registers the virtual model `router/auto`. Pi calls its `route()` before EVERY LLM request;
 * we answer with the physical model and effort the policy chose. Pi's own context assembly and
 * cache markers are left alone: no `context` handler and no handler that changes the outgoing
 * request. The only context we assemble is a sub-task's spec. The only thing we ever add to the
 * conversation is the one-line handoff note that opens a new turn before a switch onto a model
 * that refuses another model's tool calls inside a turn (policy rule switch-waits-for-turn).
 *
 *   pi -e ./src/index.ts --model router/auto     routing on
 *   /route                                        explain the latest decisions
 *   /route off | on                               pin one model | resume routing
 *   /route receipt | engine <name>
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type ExtensionAPI, type ExtensionContext, VERSION as PI_VERSION } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { estimateSwitch } from "./cost/estimator.ts";
import { createEngine, ENGINE_NAMES } from "./engines/index.ts";
import { liveNotice } from "./observe/notice.ts";
import { buildReceipt, explainRecent, formatReceipt } from "./observe/receipt.ts";
import { TraceWriter } from "./observe/trace.ts";
import { Pacer, pace } from "./pace.ts";
import { floorTier } from "./policy/decide.ts";
import { parsePolicy, parsePricing } from "./policy/schema.ts";
import { Router } from "./router.ts";
import { runChild } from "./subtask/run.ts";
import { approxTokens, buildSpec, sha256 } from "./subtask/spec.ts";
import { EFFORTS, type ModelChoice, type PoolModel } from "./types.ts";

const VIRTUAL = { provider: "router", id: "auto" } as const;
const SUBTASK_TIMEOUT_MS = 15 * 60 * 1000;

/** Folder holding policy.yaml and pricing.yaml: ROUTER_HOME, else the nearest parent of this file that has them. */
function findHome(): string {
	if (process.env.ROUTER_HOME) return resolve(process.env.ROUTER_HOME);
	let dir = dirname(fileURLToPath(import.meta.url));
	for (let i = 0; i < 4; i++) {
		if (existsSync(join(dir, "policy.yaml"))) return dir;
		dir = dirname(dir);
	}
	throw new Error("routed-harness: policy.yaml not found; set ROUTER_HOME to the folder that holds it");
}

/**
 * Per-run settings. Environment variables win; otherwise `run.json` next to policy.yaml
 * (written by the Harbor agent in eval/routed_pi.py for each trial); otherwise defaults.
 */
function runSettings(home: string) {
	const file = join(home, "run.json");
	const json: Record<string, string | undefined> = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
	return {
		traceDir: process.env.ROUTER_TRACE_DIR ?? json.traceDir,
		taskId: process.env.ROUTER_TASK_ID ?? json.taskId ?? null,
		engine: process.env.ROUTER_ENGINE ?? json.engine ?? "heuristic",
		/** Select router/auto at session start even if Pi was launched with a physical model. */
		autoselect: (process.env.ROUTER_AUTOSELECT ?? json.autoselect) === "1",
	};
}

function textOf(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.flatMap((b) => (b?.type === "text" && typeof b.text === "string" ? [b.text] : [])).join("\n");
}

export default function routedHarness(pi: ExtensionAPI) {
	const home = findHome();
	const policy = parsePolicy(readFileSync(join(home, "policy.yaml"), "utf8"));
	const prices = parsePricing(readFileSync(join(home, "pricing.yaml"), "utf8"), policy);
	const settings = runSettings(home);
	const poolByKey = (key: string): PoolModel => policy.pool.find((m) => m.key === key) as PoolModel;
	const poolKeyOf = (m: { provider: string; id: string } | undefined) => policy.pool.find((p) => p.provider === m?.provider && p.id === m?.id)?.key;

	let ctxNow: ExtensionContext | undefined;
	let router: Router | undefined;
	let trace: TraceWriter | undefined;
	let subtasksRun = 0;
	const pacer = new Pacer(Object.fromEntries(policy.pool.map((m) => [m.key, prices[m.key].rateLimit])));

	const physical = (ctx: ExtensionContext, key: string) => {
		const p = poolByKey(key);
		const model = ctx.modelRegistry.find(p.provider, p.id);
		if (!model) throw new Error(`routed-harness: allowed model ${p.provider}/${p.id} ("${key}") is not in Pi's catalog`);
		return model;
	};

	/** The hosted judge: one prompt to the cheapest allowed model. Used only by the llm-judge engine. */
	const complete = async (prompt: string, signal?: AbortSignal): Promise<string> => {
		if (!ctxNow) throw new Error("no session");
		const model = physical(ctxNow, policy.routable[0].key);
		const reply = await ctxNow.modelRegistry
			.streamSimple(
				model,
				{
					messages: [{ role: "user", content: prompt, timestamp: Date.now() }],
				},
				{ signal },
			)
			.result();
		return textOf(reply.content);
	};

	const ensureRouter = (ctx: ExtensionContext): Router => {
		ctxNow = ctx;
		if (router) return router;
		const sessionId = ctx.sessionManager.getSessionId();
		trace = new TraceWriter(resolve(settings.traceDir ?? join(ctx.cwd, ".pi", "router")), sessionId);
		const engine = createEngine(settings.engine, { complete });
		router = new Router({
			policy,
			prices,
			engine,
			sink: trace.write,
			sessionId,
			taskId: settings.taskId,
		});
		trace.markLoaded({
			plugin: "pi-routed-harness",
			piVersion: PI_VERSION,
			policyVersion: policy.version,
			engine: engine.name,
			mode: ctx.mode,
			selectedModel: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : null,
			pool: policy.pool.map((m) => `${m.key}=${m.provider}/${m.id}`),
		});
		return router;
	};

	/** Shows a line to the engineer: in Pi's UI when there is one, otherwise on stderr (e.g. `pi -p`). */
	const announce = (ctx: ExtensionContext, text: string, level: "info" | "warning" = "info") => {
		if (ctx.hasUI) ctx.ui.notify(text, level);
		else process.stderr.write(`${text}\n`);
	};

	// ---- context integrity ----------------------------------------------------------------------
	// The plugin never touches the request Pi builds. A model that refuses another model's tool calls
	// inside the current turn (Gemini) can still be switched onto at the start of a turn, so the
	// router opens one with a single user message sent through Pi's own message API.
	let lastTaskText = "";
	const openTurn = (r: Router) => {
		if (r.handoffNoteQueued) return;
		r.handoffNoteQueued = true;
		pi.sendUserMessage(policy.context.handoffNote, { deliverAs: "steer" });
	};

	const finishTask = (ctx: ExtensionContext, notify: boolean) => {
		if (!router || !trace || !router.records.length) return;
		router.flush();
		const receipt = buildReceipt(router.records, policy, prices);
		const text = formatReceipt(receipt);
		trace.writeReceipt(receipt, text);
		if (notify) ctx.ui.notify(text, "info");
	};

	// ---- level 1: between LLM calls -------------------------------------------------------------
	pi.registerVirtualModel({
		provider: VIRTUAL.provider,
		id: VIRTUAL.id,
		name: "Routed (policy-controlled)",
		thinkingLevels: [...EFFORTS],
		async route(request, ctx) {
			const r = ensureRouter(ctx);
			// Trust Pi's transcript over our memory for "which model answered last" (resume, /route on).
			// On a retry the model that just failed is the current one, even if it never answered.
			const prevKey = poolKeyOf(request.reason === "retry" && request.failed ? request.failed.model : request.previous?.model);
			if (!prevKey) r.current = null;
			else if (r.current?.model !== prevKey)
				r.current = {
					model: prevKey,
					effort: (request.previous?.thinkingLevel as ModelChoice["effort"]) ?? poolByKey(prevKey).defaultEffort,
				};

			// The task is the engineer's last message, not the router's own handoff note.
			const note = policy.context.handoffNote;
			const taskText = textOf(
				request.messages
					.filter((m) => m.role === "user")
					.map((m) => textOf(m.content))
					.filter((t) => t.trim() !== note)
					.at(-1),
			);
			lastTaskText = taskText;
			// A request whose last message is a user message opens a new turn.
			const turnOpen = request.messages.at(-1)?.role === "user";
			// 4 characters per token; the messages include Pi's system prompt and tool list.
			const requestTokens = Math.ceil(JSON.stringify(request.messages).length / 4);
			const before = r.current ? { ...r.current } : null;
			const decision = await r.decideCall(request.reason, taskText, requestTokens, turnOpen);
			if (decision.rulesFired.includes("switch-waits-for-turn")) openTurn(r);

			// Seen by the engineer, never by the model: a session entry, a status line and a notice.
			pi.appendEntry("routed-harness.decision", {
				action: decision.action,
				rule: decision.rule,
				model: decision.choice.model,
				effort: decision.choice.effort,
			});
			ctx.ui.setStatus("route", `route: ${decision.choice.model}/${decision.choice.effort}`);
			// A model change is shown as one short line, never as a question: the router decides in the background.
			const live = liveNotice(decision, before, poolByKey);
			if (live) announce(ctx, live);
			// Plain stays stay quiet (the footer and /route have them). A rule that stopped something is worth a line.
			else if (["cost-ceiling", "switch-limit", "sensitive-floor", "latency-target"].includes(decision.rule)) {
				announce(ctx, `router: ${decision.explanation}`, "warning");
			}
			// Free-tier limits: wait here rather than let the provider refuse the call (Pi does not retry that refusal).
			const waitedMs = await pace(pacer, decision.choice.model, requestTokens);
			if (waitedMs > 0) {
				r.notePaced(waitedMs);
				trace?.pace({ atMs: Date.now(), model: decision.choice.model, waitedMs });
			}
			return {
				model: physical(ctx, decision.choice.model),
				thinkingLevel: decision.choice.effort,
			};
		},
	});

	// ---- signals: what the run itself shows -----------------------------------------------------
	pi.on("session_start", async (_e, ctx) => {
		ensureRouter(ctx);
		if (settings.autoselect) {
			const v = ctx.modelRegistry.find(VIRTUAL.provider, VIRTUAL.id);
			const ok = v ? await pi.setModel(v) : false;
			trace?.markLoaded({
				plugin: "pi-routed-harness",
				autoselect: ok ? "router/auto selected" : "FAILED to select router/auto",
			});
		}
	});

	pi.on("tool_result", async (e, ctx) => {
		const r = ensureRouter(ctx);
		r.event({ type: "appended", chars: textOf(e.content).length });
		const input = e.input as { command?: unknown; path?: unknown };
		if (e.toolName === "bash" && typeof input.command === "string") r.event({ type: "bash", command: input.command, isError: e.isError });
		else if ((e.toolName === "edit" || e.toolName === "write") && typeof input.path === "string") r.event({ type: "edit", path: input.path, isError: e.isError });
		else if (e.toolName === "read" && typeof input.path === "string") r.event({ type: "read", path: input.path });
		// If what just happened will make the policy move onto a model that only accepts a switch at
		// the start of a turn, open that turn now, before Pi builds the next request.
		const routing = ctx.model?.provider === VIRTUAL.provider && ctx.model?.id === VIRTUAL.id;
		if (routing && (await r.wantsNewTurn(lastTaskText))) openTurn(r);
	});

	pi.on("turn_end", (_e, ctx) => ensureRouter(ctx).event({ type: "turn_end" }));

	// A compaction replaces the history with a summary: whatever was cached is gone.
	pi.on("session_compact", (_e, ctx) => ensureRouter(ctx).event({ type: "compaction" }));

	// The provider's own token counts, logged next to the estimate made before the call.
	pi.on("message_end", (e, ctx) => {
		const m = e.message;
		if (m.role !== "assistant") return;
		const r = ensureRouter(ctx);
		// A refused call carries no usage worth pricing; it is a signal, not a call.
		if (m.stopReason === "error") return r.recordFailure(m.errorMessage);
		if (m.stopReason === "aborted" || !m.usage) return;
		r.recordUsage({
			provider: m.provider,
			model: m.model,
			effort: (m as { thinkingLevel?: string }).thinkingLevel ?? null,
			input: m.usage.input,
			cacheRead: m.usage.cacheRead,
			cacheWrite: m.usage.cacheWrite,
			output: m.usage.output,
			reportedCostUsd: m.usage.cost?.total ?? 0,
		});
	});

	pi.on("agent_end", (_e, ctx) => finishTask(ctx, true));
	pi.on("session_shutdown", (_e, ctx) => finishTask(ctx, false));

	// ---- the engineer can see it and stop it ----------------------------------------------------
	pi.registerCommand("route", {
		description: "Explain routing decisions. /route off pins one model, /route on resumes, /route receipt, /route engine <name>",
		getArgumentCompletions: (prefix) => ["off", "on", "receipt", "engine heuristic", "engine llm-judge"].filter((s) => s.startsWith(prefix)).map((s) => ({ value: s, label: s })),
		handler: async (args, ctx) => {
			const r = ensureRouter(ctx);
			const [cmd, arg] = args.trim().split(/\s+/);
			if (cmd === "off") {
				const p = poolByKey(policy.pinnedModel);
				const ok = await pi.setModel(physical(ctx, p.key));
				if (ok) pi.setThinkingLevel(p.defaultEffort);
				ctx.ui.setStatus("route", ok ? `route: OFF (pinned ${p.key})` : undefined);
				ctx.ui.notify(
					ok ? `Routing is OFF. Pi is pinned to ${p.provider}/${p.id} at ${p.defaultEffort} effort. /route on to resume.` : `Could not pin ${p.provider}/${p.id}: no credentials.`,
					ok ? "info" : "error",
				);
			} else if (cmd === "on") {
				const v = ctx.modelRegistry.find(VIRTUAL.provider, VIRTUAL.id);
				const ok = v ? await pi.setModel(v) : false;
				ctx.ui.notify(ok ? "Routing is ON (model router/auto)." : "Could not select router/auto.", ok ? "info" : "error");
			} else if (cmd === "receipt") {
				ctx.ui.notify(formatReceipt(buildReceipt(r.records, policy, prices)), "info");
			} else if (cmd === "engine") {
				if (!arg || !(ENGINE_NAMES as readonly string[]).includes(arg)) ctx.ui.notify(`Engine is "${r.engine.name}". Available: ${ENGINE_NAMES.join(", ")}`, "info");
				else {
					r.engine = createEngine(arg, { complete });
					ctx.ui.notify(`Decision engine is now "${arg}". The policy is unchanged (v${policy.version}).`, "info");
				}
			} else {
				const on = ctx.model?.provider === VIRTUAL.provider && ctx.model?.id === VIRTUAL.id;
				ctx.ui.notify(`Routing is ${on ? "ON" : "OFF"} | engine: ${r.engine.name} | policy v${policy.version}\n${explainRecent(r.records)}`, "info");
			}
		},
	});

	// ---- level 2: sub-tasks in a fresh context --------------------------------------------------
	pi.registerTool({
		name: "delegate_subtask",
		label: "Delegate sub-task",
		description:
			"Hand a self-contained piece of work (e.g. writing docs, a mechanical rename, adding tests for finished code) to a fresh agent that does NOT see this conversation. It receives only the spec you write here, so include everything it needs. Returns its report.",
		promptSnippet: "delegate_subtask: run a self-contained piece of work in a fresh, cheaper context from a written spec",
		parameters: Type.Object({
			goal: Type.String({ description: "What to do, in one or two sentences" }),
			files: Type.Array(Type.String(), {
				description: "Paths the work involves",
			}),
			known_facts: Type.String({
				description: "What you already learned that the sub-task must not rediscover: names, decisions, conventions, commands that work",
			}),
			constraints: Type.String({
				description: "What must not change or be touched",
			}),
			done_when: Type.String({
				description: "A checkable completion criterion",
			}),
		}),
		async execute(_id, params, signal, _onUpdate, ctx) {
			const r = ensureRouter(ctx);
			if (subtasksRun >= policy.subtask.maxPerTask) {
				return {
					content: [
						{
							type: "text",
							text: `Refused by policy: at most ${policy.subtask.maxPerTask} sub-tasks per task. Do this work yourself.`,
						},
					],
					details: undefined,
				};
			}
			subtasksRun++;
			const spec = buildSpec(params);
			const parent = r.state.snapshot(Date.now());

			// Policy for a sub-task: the default sub-task model, raised to the parent task's floor.
			let model = poolByKey(policy.subtask.defaultModel);
			const floor = floorTier(policy, parent);
			const rulesFired = ["subtask-default"];
			if (model.tier < floor) {
				model = policy.routable.find((m) => m.tier >= floor) ?? policy.routable[policy.routable.length - 1];
				rulesFired.push("sensitive-floor");
			}
			const chosen: ModelChoice = {
				model: model.key,
				effort: model.defaultEffort,
			};
			// A fresh context has no cache to lose: priced as a cold start on the spec alone.
			const fresh = {
				...parent,
				callIndex: 0,
				prefixTokens: approxTokens(spec),
				secondsSinceLastCall: null,
				compactedSinceLastCall: false,
			};
			const estimate = estimateSwitch(fresh, null, chosen, prices);
			const explanation = `Sub-task ran on ${chosen.model} (${chosen.effort}) in a fresh context from a ${spec.length}-character spec; the parent's ${parent.prefixTokens}-token history was not sent${floor ? `; floor tier ${floor} inherited from the parent task` : ""}.`;
			ctx.ui.notify(`router: ${explanation}`, "info");

			const child = await runChild({
				provider: model.provider,
				model: model.id,
				effort: chosen.effort,
				spec,
				cwd: ctx.cwd,
				signal,
				timeoutMs: SUBTASK_TIMEOUT_MS,
			});
			const usage = {
				uncachedInput: child.usage.input,
				cacheRead: child.usage.cacheRead,
				cacheWrite: child.usage.cacheWrite,
				output: child.usage.output,
			};
			const p = prices[chosen.model];
			const listCostUsd = (usage.uncachedInput * p.input + usage.cacheRead * p.cacheRead + usage.cacheWrite * p.cacheWrite + usage.output * p.output) / 1e6;
			r.event({ type: "extra_cost", costUsd: listCostUsd });
			r.addRecord({
				ts: new Date().toISOString(),
				level: "subtask",
				reason: "subtask",
				engine: {
					name: "none",
					usesLlm: false,
					input: { signals: fresh, current: null, taskTextChars: spec.length },
					output: {
						engine: "none",
						model: chosen.model,
						effort: chosen.effort,
						confidence: 1,
						reason: "sub-tasks are routed by policy alone",
					},
					latencyMs: 0,
				},
				policy: {
					version: policy.version,
					rule: rulesFired[rulesFired.length - 1],
					rulesFired,
					action: "start",
					explanation,
				},
				estimate,
				previous: null,
				chosen,
				loses: ["the parent's conversation history (replaced by the written spec)"],
				actual: child.calls
					? {
							provider: child.provider ?? model.provider,
							model: child.model ?? model.id,
							effort: chosen.effort,
							...usage,
							reportedCostUsd: child.usage.cost,
							listCostUsd: Math.round(listCostUsd * 1e6) / 1e6,
							latencyMs: child.durationMs,
						}
					: null,
				subtask: {
					specChars: spec.length,
					specSha256: sha256(spec),
					parentPrefixTokens: parent.prefixTokens,
				},
				outcome: null,
			});
			const report = child.ok ? child.text || "(sub-task finished without a report)" : `Sub-task failed: ${child.error}\n${child.text}`;
			return {
				content: [{ type: "text", text: report.slice(0, 8000) }],
				details: undefined,
			};
		},
	});
}
