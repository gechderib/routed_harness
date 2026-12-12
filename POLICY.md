# Routing policy, version 1.5.0

This page explains, in plain words, what the router is allowed to do. The rules themselves live in
one file, [policy.yaml](policy.yaml). Every number on this page is a line in that file. To change
the router's behaviour you edit that file and raise its `version`; you do not touch code.

## Who decides what

Three parts take part in every decision. Only one of them decides.

| Part | What it does | Can it choose the model? |
|---|---|---|
| Decision engine | Looks at the run and gives advice: "use this model, I am this sure" | No. It only advises |
| Cost estimate | Prices the next call two ways: staying, and switching | No. It only reports |
| **Policy** (this page) | Applies the rules below to the advice and the prices | **Yes. Always the last word** |

The engine can be swapped (`/route engine heuristic` or `/route engine llm-judge`) and the rules
stay the same. The text of a task is never read by the policy. One engine (`llm-judge`) does read
it, which is why its answer is treated as advice and the floors are applied after it.

## The models

| Name | Model | Tier | List price per million tokens (input / output) |
|---|---|---|---|
| `cheap` | Google `gemini-3.1-flash-lite` | 1 | $0.25 / $1.50 |
| `strong` | Google `gemini-4-hydrogen` | 2 | $1.50 / $7.50 |
| `backup` | Groq `openai/gpt-oss-120b` (`backup_only`) | 1 | $0.33 / $0.71 |

A higher tier is a stronger and dearer model. Prices and each provider's cache behaviour are in
[pricing.yaml](pricing.yaml). Every dollar figure in this repository is computed at these list
prices. A `backup_only` model is never offered to an engine and never chosen by a step rule; only
`provider-trouble-fallback` moves onto it and `backup-return` moves off it.

A new task starts on `cheap`. With routing switched off (`/route off`), Pi is pinned to `strong`.

## The rules

Each heading is a rule id. The same id appears in every trace record and in `/route`, so any
decision can be traced back to one paragraph here. The floor (`sensitive-floor`) is always applied
last, whatever the other rules said.

### allowed-models

The router only ever uses the models in the table above. If the engine names anything else, that
advice is thrown away. Reasoning effort is capped at each model's `max_effort`.

### start

The first call of a task goes to `start_model` (`cheap`) at its default effort. Nothing is cached
yet, so starting anywhere costs the same to begin with.

### engine-advice

If the engine advises a different model and its confidence is at least 0.6
(`no_switch.min_engine_confidence`), the policy considers that model. Considering is not the same
as accepting: every rule below can still block or change it.

### ignore-low-confidence

Advice with confidence under 0.6 is ignored and the reason is written to the trace.

### step-up-on-signals

The run itself can show it is in trouble. Four signals are counted (failures over the last 8
turns):

| Signal | Fires at |
|---|---|
| Shell commands that failed | 2 |
| Test runs that failed | 2 |
| Edits to the same file since tests last passed | 3 |
| Turns with no new file edited and no passing test run | 4 |

When at least 2 of the four signals fire at the same time (`step_up.signals_needed`; any two, in any combination), the router moves up one tier. On
the top tier it raises reasoning effort one notch instead. The counters restart after a switch so
the new model gets a fair start.

### step-down-needs-clean-run

The router steps back down only after 3 turns in a row without a tool error
(`step_down.clean_turns`) **and** when the engine is at least 0.8 sure
(`step_down.min_engine_confidence`). Otherwise it stays and says why.

### step-down-must-pay-back

Switching throws away the warm cache: the whole conversation is billed again at the new model's
full price. So a step down while the cache is warm is allowed only if the saving earns that extra
cost back within 6 following calls (`step_down.payback_within_calls`). If the cache is already
cold there is nothing to lose and the step down is allowed.

### cost-ceiling

Once a task has spent $1.50 at list prices (`cost_ceiling_usd_per_task`), the router stops stepping
up. Floors still apply.

### latency-target

If the median call is slower than 45 seconds (`latency_target_ms_per_call`), the router does not
raise reasoning effort.

### switch-limit and switch-spacing

At most 4 switches per task (`no_switch.max_switches_per_task`), and at least 3 calls between two
switches (`no_switch.min_calls_between_switches`). This stops the router from flapping.

### retry-stays and direct-stays

When Pi retries a failed call, or makes a housekeeping call such as a compaction summary, the model
does not change.

### provider-trouble-fallback

A provider can refuse a call because it is receiving too many requests (429) or is overloaded
(503). After 2 refusals in a row on the same model (`provider_trouble.failures_before_fallback`),
the retry goes to another allowed model instead of waiting, preferring one on a different provider
(if Google is in trouble, the other Google model probably is too), so with the current pool it
lands on `backup`. This rule obeys the floor, the switch limit and the cost ceiling. If a floor
leaves no other model, the router keeps retrying the same one.

### backup-return

A `backup_only` model only covers for a failing provider. After it has answered
`no_switch.min_calls_between_switches` calls, and the start model last refused a call at least
`provider_trouble.retry_start_model_after_sec` (300) seconds ago, the router goes back to the start
model. Without the wait it would return while the provider is still overloaded and lose two calls
each time. The usual
switch limit and floor still apply.

### switch-waits-for-turn

The router never changes the request Pi sends. That matters here: Gemini models refuse a
conversation in which another model made tool calls during the current turn (HTTP 400), but accept
the same tool calls once they belong to an earlier turn. A turn starts at a user message.

So a switch onto a model marked `switch_in_needs_new_turn` (both Gemini models) is only made on a
call that opens a turn. When the policy wants such a switch in the middle of a task, the router
sends one line as a user message (`context.handoff_note`), through the same Pi feature an engineer
uses to type a message while the agent is working. That opens a turn, and the switch happens on
the next call. Normally the note is sent as soon as a tool result makes the switch due, so no call
is lost. If a call arrives without it, the switch is held for that one call, the reason is written
to the trace under this rule id, and the note is sent then. The note is visible in the conversation
and each turn the router opened is flagged in its trace record (`handoffNote`).

### sensitive-floor (always applied last)

Once a task reads, edits or runs anything under `payments/` or `auth/`, it never runs below tier 2
for the rest of the task. This rule runs after the engine's advice and after every other rule, and
it can only raise the model, never lower it. Nothing written in a ticket, and nothing an engine
says, can take a task under a floor.

### subtask-default

A sub-task (a self-contained piece of work handed to a fresh agent with a written spec) runs on
`cheap`, raised to the parent task's floor if one applies. At most 3 sub-tasks per task.

### stay

No rule asked for a change, so the model stays. This is the most common outcome, and the cheapest:
the cache stays warm.

## What every decision leaves behind

One line in a trace file with: what the engine was shown and what it advised, the rule that
decided, the price of staying and of switching estimated before the call, and the tokens the
provider actually reported after it. At the end of a task the router prints a receipt: models used,
cost, cache hit rate and an estimate of what the same task would have cost pinned to `strong`.

## Changes

| Version | Date | Change |
|---|---|---|
| 1.5.0 | 11 Dec 2026 | Removed the request repair (`gemini-history-repair`): the plugin no longer changes any request. Added `switch-waits-for-turn` and the handoff note instead |
| 1.4.0 | 11 Dec 2026 | Cheap model is `gemini-3.1-flash-lite`, so the strong model costs at least three times the cheap one on every token price (the brief's pool rule). No rule changed; the cost estimate now uses the cached share and median output the session has shown |
| 1.3.3 | 11 Dec 2026 | Strong model is `gemini-4-hydrogen`: `gemini-4-argon` answers 404 and `gemini-4-carbon` answers 429 "limit: 0" on this key (free tier); prices back to $1.50 / $7.50 |
| 1.3.2 | 11 Dec 2026 | Strong model is `gemini-4-carbon`: the API answers 404 for `gemini-4-argon` ("no longer available to new users"); same list price |
| 1.3.1 | 11 Dec 2026 | `backup-return` waits `provider_trouble.retry_start_model_after_sec` (300) after the start model last refused a call |
| 1.3.0 | 11 Dec 2026 | New models (Gemini 3.8 Flash, Gemini 4 Argon, Groq GPT-OSS 120B as `backup_only`); added `backup-return`; the fallback prefers another provider |
| 1.2.0 | 10 Dec 2026 | Made the Gemini request repair a visible setting (`gemini-history-repair`) |
| 1.1.0 | 9 Dec 2026 | Added `provider-trouble-fallback` |
| 1.0.0 | 8 Dec 2026 | First version |
