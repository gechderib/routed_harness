# Known gaps

What this plugin does not do, does badly, or has not been shown to do. Each gap says what it could
change in the results.

## Money and measurement

1. **Costs are list prices, not read from an invoice.** The brief asks for cost "at the prices you paid".
   The held-out runs used a paid Gemini key on prepaid credit (the Groq backup is on its free tier
   and was never called). Every cost is the provider's reported tokens multiplied by the list
   prices in `pricing.yaml` (they match Pi's model catalog). I have not reconciled the $7.57 total
   against Google's billing page; if a list price is wrong, every figure is wrong by the same
   factor.
2. **The "if pinned" figure is an estimate.** It prices the same calls on the strong model with an
   unbroken cache and the same output sizes. A pinned run would not make the same calls. The
   measured comparison is configuration A in `RESULTS.md`, not this figure.
3. **Warm or cold cache, and how much of it, is inferred before the call.** The estimator uses the
   provider's cache lifetime and minimum size, corrected by what the last call showed: no cached
   tokens on a second call in a row means cold, a hit under the minimum means warm, and a warm
   prefix is priced as cached only for the share the last call read from cache. That share lags
   the truth by one call (in `2026-12-11_hand-tests` it rose from 20% to 71% over six calls), a
   candidate model is given the current model's share because its own is unknown, and before any
   observation the share is 1. The Gemini lifetime (3,600 s) and minimum (4,096 tokens) were read
   on 8 December for another Gemini model; my traces show hits from about 2,600 tokens, so the
   minimum is wrong for these models. Groq's values (300 s, 1,024 tokens) are an assumption.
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

11. **Model choice was made on a free-tier key.** The held-out runs used a paid key, but the pool
    was fixed before that. On 11 December
    `gemini-4-argon` answered 404 ("no longer available to new users") and `gemini-4-carbon`
    answered 429 with "limit: 0" on the free key, so the strong model is `gemini-4-hydrogen`, and I kept it for the paid
    runs. On the free tier it allowed 5 requests a minute and 20 a day; I have not measured the
    paid tier's limits, only that 704 calls passed without a refusal. Gemini 3.8 Flash also answered 503 "high demand" in three of my hand tests. The Groq
    backup has free-tier limits I have not measured, and `cost_ceiling_usd_per_task` (1.50) is
    computed at list prices, not billed. If a task does not finish for any of these reasons,
    `RESULTS.md` lists it as not passed, not as skipped.

## Context

12. **The router adds one user message when it has to switch onto Gemini in the middle of a task.**
    It does not change the request Pi builds, but the conversation gains a line the engineer did
    not type (`context.handoff_note`, flagged `handoffNote` in the trace). The model reads it. I
    have not measured whether that line changes the work that follows, and until policy 1.5.0 the
    plugin instead marked replayed tool calls in the request; evidence dated before that
    (`contextRepair` in older traces) describes the removed code.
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

17. **`pi install git:...` was checked on an earlier commit.** It installed and loaded the plugin
    from the published repository on 11 December (`2026-12-11_pi-install-git.txt`), at the commit
    published that day (policy 1.2.0). I have not repeated it on the final commit.
18. **Switching at a turn boundary rests on nine switches.** Gemini accepted another model's
    tool calls once a new turn had opened in two probes and one plugin run
    (`2026-12-11_turn-boundary/`), and in all nine switches of the held-out runs, on histories of
    11,000 to 190,000 tokens. I rely on Google's rule that only the current turn is checked; a
    refused switch is a 400, which Pi does not retry. If Pi ever fails to deliver the note before
    the next request, an ordinary switch is held for one call (`switch-waits-for-turn`), but a
    switch the floor requires is still made, and would be refused in the same way. The note has
    costs of its own: gaps 26 and 27.
19. **The backup is a weaker model than the strong one.** A fallback during sensitive work is
    prevented by the floor (the backup is tier 1), so such a task keeps retrying Gemini instead.
20. **The Groq backup can end a task with a malformed tool call.** In a hand test on 11 December,
    after a fallback from Gemini 3.8 Flash (two 503 "high demand" refusals) the Groq model wrote
    tool-call arguments that were not valid JSON; Pi reported "Failed to parse tool call arguments
    as JSON" and stopped, the receipt counting it as a refused call of kind `other`. Pi does not
    retry that error, so the router is never asked to choose again. The backup keeps a task alive
    through a Google outage but is less reliable than the models it stands in for.
21. **"Cheapest" is judged on input prices.** The pool rule (strongest at least three times the
    cheapest per token) holds between `strong` and `cheap` on input (6 times), output (5 times) and
    cached input (3 times). The Groq backup has a lower output price ($0.71) than `cheap` ($1.50)
    but a higher input and cached-input price; agent calls are mostly input, so configuration B is
    pinned to `cheap`, not to the backup.
22. **The cheap model changed late.** Hand tests before policy 1.4.0 used Gemini 3.8 Flash as
    `cheap` (it is only twice cheaper than the strong model, which broke the pool rule). Evidence
    dated before the change describes that pool; the held-out runs use the pool in `policy.yaml`.
23. **The pacer was not used in the held-out runs.** `src/pace.ts` holds requests back under a
    per-minute limit listed in `pricing.yaml` (`rate_limit`). I wrote it because Pi 1.8.0 does not
    retry Google's free-tier 429, so a task ended at its first refusal (seen on a practice task,
    11 December). For the held-out runs the key was paid and no limit was set, so nothing waited:
    A and B ran on Harbor's stock `pi` agent with no extension, and Best logged six "waits" of 1 ms
    that are a rounding artefact (`traces/best/*/pace.jsonl`). The pacer is tested
    (`tests/pace.test.ts`) and was exercised on one free-tier practice task only.
24. **A first held-out attempt was thrown away.** On 11 December I started the five tasks on a
    free-tier key with A and B in parallel. The strong model's daily limit (20 requests) ran out,
    tasks ended on 429, and five environments failed while Docker was pulling images. I stopped
    it, deleted the output, and re-ran all three configurations from scratch on a paid key, one at
    a time, with the same code and policy. No result from the first attempt is reported anywhere,
    and I did not change the policy between the two.
25. **The runs were made from a working tree, not a commit.** The plugin code is commit `385eb02`;
    `pricing.yaml` (rate limits removed), `eval/run.sh` and `eval/collect.ts` (parsing "id: link"
    lines, wording) were changed after it and committed together with the runs.

## Found in the held-out runs (not fixed)

Details in [FAILURES.md](FAILURES.md). The code is unchanged since the runs.

26. **The handoff note is sent when no switch follows.** A step down the engine advises is held
    for a new turn, the note opens one, and the new turn counts as stalled, so the step down is
    dropped. 11 of 20 notes ended this way; each one prompts the agent to keep working.
27. **A note can reopen a finished task.** Two of the three step downs were the last call of their
    task, on a cold cache, with nothing left to do.
28. **Effort is raised soon after a step up.** Four of five tasks went to high effort within
    eight calls of reaching the strong model, which roughly doubled the cost of each call.
29. **Starting cheap cost money on a task set the cheap model cannot solve.** B passed 0 of 5;
    Best stepped up on all five and paid for an uncached history each time.
30. **The estimator assumes a cold cache on the call after a switch** and can be several times
    too high there (`ytmusicapi` record 71: $0.123 estimated, $0.017 reported).
31. **The second provider was never called in the held-out runs.** The pool has two providers,
    but Groq is backup only and no call was refused, so all 345 Best calls went to Google. Routing
    between providers is shown by hand tests only.

    **No sub-task and no compaction happened in the held-out runs either.** The agent never called the
    sub-task tool (0 sub-tasks in `runs/summary.json`) and Pi never compacted (no record has
    `compactedSinceLastCall`). The second routing level and the treatment of compaction as a cache
    reset are shown by tests and probes only; the traces have no sub-task spec to draw.
32. **`RESULTS.md` counts effort changes as switches.** Of Best's 13, nine changed the model and
    four raised effort on the same model.
33. **Rules never seen live.** `provider-trouble-fallback`, `backup-return`, `sensitive-floor` and
    the cost ceiling did not fire in the held-out runs (no refusals, no sensitive paths, highest
    task cost $1.48 against $1.50). They are covered by tests and hand tests only.
34. **The second engine was not run on the held-out tasks.** Best used the `heuristic` engine on
    every call (`ROUTER_ENGINE` default). I named it my best engine by design, because it adds no
    cost per decision and cannot be moved by task text, not because I compared the two.
    `llm-judge` is covered by tests and hand tests only.
35. **The estimator tracks one cache, the last model's.** A model the task left a minute ago can
    still hold a cache (`ytmusicapi` record 70 read 70,816 cached tokens on return). The estimate
    assumes none, so it overstates the cost of switching back, and the policy never asks whether a
    step down will have to be reversed.
36. **Forecasts were not conditional on my own mitigations.** Two of the three predicted failures
    were removed by changes I made after forecasting (turn-boundary switching; a paid key and
    sequential runs). The Brier score of 0.2575 measures those stale numbers (FAILURES.md).
