# Design

A Pi plugin that picks a model and reasoning effort before every LLM call, from a readable policy,
and prices each switch before making it. Platform: Pi `@earendil-works/pi-coding-agent` 1.8.0,
run through Harbor 0.28.0 with its `pi` agent adapter (ours, `eval/routed_pi.py`, subclasses it only
to load the plugin; `loaded.jsonl` in each run's trace records Pi version, policy version and engine).

```
Pi events -> signals -> engine -> cost estimate -> POLICY -> model + effort -> Pi
                                                              \-> trace line, receipt, /route
```

Only `src/index.ts` imports Pi. Signals, engines, cost, policy and trace are pure functions, so any
decision can be replayed from its trace line (`npm run replay`).

## Engines and policy

Every engine implements `suggest({signals, current, pool, taskText}) -> {model, effort, confidence,
reason}`. `heuristic` uses no LLM and never reads task text: it scores trouble from failed tests and
commands, repeated edits and stalled turns. `llm-judge` asks the cheap model once per user message and
abstains (confidence 0) on any failure. The engine's answer is advice. `policy.yaml` holds every
threshold and `src/policy/decide.ts` applies them in the order [POLICY.md](POLICY.md) lists; the
sensitive-path floor runs last, so neither an engine nor task text can go under it.

## Switch cost

Before each call the estimator prices staying and switching from the same inputs:

```
stay   = prefix x (cache_read if warm else cache_write) + appended x input + expected_output x output
switch = (prefix + appended) x cache_write(candidate)   + expected_output x output(candidate)
```

`prefix` is the previous call's reported input plus output (on the first call, the request's size).
`appended` is tool output Pi has added since, at 4 characters per token. The cache is warm only if
the last call was on the same model, ended inside that provider's cache lifetime, the prefix exceeds
its caching minimum, Pi has not compacted, and the provider did not report zero cached tokens on its
last call. Prices and lifetimes are in `pricing.yaml`. The estimate is logged with the decision; the
provider's cached, uncached, written and output tokens are logged after the call.
`npm run estimates` compares the two for every call.

## Two levels of routing

| | Between LLM calls | Sub-task (`delegate_subtask`) |
|---|---|---|
| Context received | Pi's whole conversation, rebuilt by Pi | Only a written spec: goal, files, known facts, constraints, done-when |
| Cost | Prefix re-billed as a cache write on the new model | Cold start on the spec alone; parent history not sent |
| Policy | All rules | Default sub-task model, raised to the parent's floor |

## What a switch loses, and compaction

A model switch loses the warm cache and the previous model's thinking blocks, which Pi drops when it
rebuilds the request; both are listed in the trace record (`loses`). Changing effort on the same
model also resets the cache on Gemini (documented) and is assumed to elsewhere. Compaction replaces
the history with a summary, so it is treated as a cache reset: the next estimate is cold, and the
compaction request itself never changes model (`direct-stays`).

The plugin leaves Pi's request alone except in one case, a switch onto Gemini after tool calls were
made by another model. Gemini refuses unsigned tool calls (HTTP 400; probe
`2026-12-08_switch-into-gemini_fails`). With `context.gemini_tool_call_repair` on, `src/context/repair.ts`
adds Google's documented marker to those calls and changes no text or order. Each repaired request
is flagged in its trace (`contextRepair`). It can be turned off in `policy.yaml`.

## Does a model change take effect at the next call?

Yes. Pi calls `route()` before every request and sends it to the model returned. Tested with a probe
extension that sends the first N requests to model A and the rest to model B, read from Pi's
assistant messages (`provider`, `model`, usage): Gemini then Nemotron
(`2026-12-08_gemini-then-nemotron_switch-works`), and Nemotron then Gemini with the repair
(`2026-12-09_switch-into-gemini_repaired`).

## Run signals

Step up needs two of four signals (failed commands, failed test runs, repeated edits to one file,
turns without progress). Step down needs three clean turns, a confident engine and a payback within
six calls, or a cold cache. Two refused calls (429, 503) in a row move a retry to the other model
unless a floor forbids it.

## What the engineer sees

`/route` explains the latest decisions with rule ids; `/route off` pins Pi to the strong model;
`/route receipt` and the end-of-task receipt show the model mix, cost, cache hit rate and an
estimate, labelled as one, of the cost had the task stayed pinned.
