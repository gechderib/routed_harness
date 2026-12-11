# Known gaps

What this plugin does not do, does badly, or has not been shown to do. Each gap says what it could
change in the results.

## Money and measurement

1. **Costs are list prices, not invoices.** Every cost is tokens reported by the provider
   multiplied by the list prices in `pricing.yaml` (they match Pi's model catalog). The Gemini key
   is a paid key, so those calls are billed, but I have not compared the sum with Google's billing
   page; if a list price is wrong, every cost figure is wrong by the same factor.
2. **The "if pinned" figure is an estimate.** It prices the same calls on the strong model with an
   unbroken cache and the same output sizes. A pinned run would not make the same calls. The
   measured comparison is configuration A in `RESULTS.md`, not this figure.
3. **Warm or cold cache is inferred before the call.** The estimator uses the provider's documented
   cache lifetime and minimum size, corrected by one observation (no cached tokens on a second call
   in a row means cold). The Gemini cache lifetime (3,600 s) and minimum size (4,096 tokens) are the values I
   documented on 8 December for an earlier Gemini model and have not re-checked for these two.
   Groq's (300 s, 1,024 tokens) are an assumption.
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
   floor moves from the strong Gemini model to the Groq backup (a tier 1 model). The trace, `/route`
   and the live notice show it; nothing stops it.
8. **Sensitive paths are matched by directory name** in file paths and shell commands. A command
   that reaches `payments/` indirectly (after a `cd`, through a glob, or from a script) is not seen,
   and the floor does not apply.
9. **Test runs are recognised from a fixed list of commands** (`pytest`, `go test`, `npm test` and
   others). A project with an unusual test command produces no test signal.
10. **The step-up thresholds are guesses.** They were set by hand and checked on small probes, not
    tuned on data.

## Cost and quota

11. **The Gemini key is on Google's free tier, so quota limits what can run.** On 11 December
    `gemini-4-argon` answered 404 ("no longer available to new users") and `gemini-4-carbon`
    answered 429 with "limit: 0" on this key, so the newest paid-only models are out of reach and
    the strong model is `gemini-4-hydrogen`. Its free-tier limit was 5 requests a minute in my 8
    December probe, so configuration A (pinned to it) and the strong part of Best can be throttled
    mid-task. Gemini 3.8 Flash also answered 503 "high demand" in three of my hand tests. The Groq
    backup has free-tier limits I have not measured, and `cost_ceiling_usd_per_task` (1.50) is
    computed at list prices, not billed. If a task does not finish for any of these reasons,
    `RESULTS.md` lists it as not passed, not as skipped.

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
14. **Effort changes are assumed to reset the cache on Groq.** Google documents this for
    Gemini. For the Groq backup it is the conservative assumption, not a measurement.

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
18. **The Gemini repair is untested for the current pair.** I showed it for a Nemotron to Gemini
    switch. Gemini 3.8 Flash to Gemini 4 Hydrogen is a switch between two different models of one
    provider; Pi also drops the earlier model's signatures there, so the repair should apply, but I
    have not run that probe (`eval/probes/run_probe.sh google/gemini-3.8-flash google/gemini-4-hydrogen 3`).
19. **The backup is a weaker model than the strong one.** A fallback during sensitive work is
    prevented by the floor (the backup is tier 1), so such a task keeps retrying Gemini instead.
20. **The Groq backup can end a task with a malformed tool call.** In a hand test on 11 December,
    after a fallback from Gemini 3.8 Flash (two 503 "high demand" refusals) the Groq model wrote
    tool-call arguments that were not valid JSON; Pi reported "Failed to parse tool call arguments
    as JSON" and stopped, the receipt counting it as a refused call of kind `other`. Pi does not
    retry that error, so the router is never asked to choose again. The backup keeps a task alive
    through a Google outage but is less reliable than the models it stands in for.
