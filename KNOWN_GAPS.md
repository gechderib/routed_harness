# Known gaps

What this plugin does not do, does badly, or has not been shown to do. Each gap says what it could
change in the results.

## Money and measurement

1. **Nothing was billed.** Both models run on free tiers. Every cost is tokens reported by the
   provider multiplied by the list prices in `pricing.yaml`. If a list price there is wrong, every
   cost figure is wrong by the same factor. There is no invoice to check against.
2. **The "if pinned" figure is an estimate.** It prices the same calls on the strong model with an
   unbroken cache and the same output sizes. A pinned run would not make the same calls. The
   measured comparison is configuration A in `RESULTS.md`, not this figure.
3. **Warm or cold cache is inferred before the call.** The estimator uses the provider's documented
   cache lifetime and minimum size, corrected by one observation (no cached tokens on a second call
   in a row means cold). The cheap model's cache lifetime (300 s) is my assumption; OpenRouter does
   not document it for this endpoint.
4. **Token counts before a call are partly estimated.** The prefix is the previous call's reported
   input plus output. Tool output added since is estimated at 4 characters per token, and the first
   call's prefix is estimated the same way from the request. Pi's tool list and the provider's real
   tokenizer are not in that estimate, so it can be off by a few tens of percent on single calls;
   `npm run estimates` reports the error against reported usage.
5. **One run per task and configuration.** There is no measure of run-to-run variation. A
   difference of one or two tasks between configurations is within noise.

## Routing

6. **No shared request budget.** Each Pi process counts on its own. Several tasks running at once
   on one key can exhaust a per-minute quota (Gemini's free tier allowed 5 requests a minute in my
   probe). I ran tasks one at a time. This is my scenario `strong-model-slow-down`.
7. **The fallback can weaken a task without asking.** After two refusals in a row, a task with no
   floor moves from the strong model to the cheap one. The trace and `/route` show it; nothing
   stops it.
8. **Sensitive paths are matched by directory name** in file paths and shell commands. A command
   that reaches `payments/` indirectly (after a `cd`, through a glob, or from a script) is not seen,
   and the floor does not apply.
9. **Test runs are recognised from a fixed list of commands** (`pytest`, `go test`, `npm test` and
   others). A project with an unusual test command produces no test signal.
10. **The step-up thresholds are guesses.** They were set by hand and checked on small probes, not
    tuned on data.

## Free tiers

11. **The free tiers limit what can be run.** The OpenRouter key allows 50 requests a day to `:free`
   models (read from the key's own status endpoint on 10 December: `free_model_daily_requests`
   limit 50), and Gemini's free tier allowed 5 requests a minute in my probe. A SWE-rebench task
   takes dozens of calls, so configurations B and Best may not finish every held-out id on a free
   key. `RESULTS.md` states which ids did not finish; they count as not passed, not as skipped.

## Context

12. **The Gemini repair rewrites the outgoing request.** The brief asks the plugin to leave Pi's
    context alone outside sub-tasks; this is the one exception, it is a setting in `policy.yaml`
    (`context.gemini_tool_call_repair`), and each repaired request is flagged in the trace. It uses
    Google's "last resort" marker. It makes Gemini accept tool calls
    made by another model. Google's documentation warns that unsigned history can reduce quality.
    I have shown the switch is accepted (`eval/probes/results/2026-12-09_*`); I have not measured
    the quality of Gemini's work after such a switch against a session that started on Gemini.
13. **A switch drops the previous model's thinking.** Pi does this; the plugin records it but does
    not replace it with a summary.
14. **Effort changes are assumed to reset the cache on OpenRouter.** Google documents this for
    Gemini. For the cheap model it is the conservative assumption, not a measurement.

## Engines and sub-tasks

15. **The hosted engine is not Jev.** `llm-judge` is my own prompt to the cheap model. It reads the
    task text, which is untrusted; the policy limits what it can cause but a ticket can still push
    it towards a dearer model within the rules.
16. **Sub-task routing depends on the model asking for it.** The `delegate_subtask` tool exists and
    is priced and traced, but the agent decides when to call it. If it was never called in the
    held-out runs, that level has no held-out evidence; `RESULTS.md` reports the count.

## Packaging

17. **`pi install git:...` was not run against the published repository.** I tested the install
    from a local checkout (`pi install /repo`) in a container.
